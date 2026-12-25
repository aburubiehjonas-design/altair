import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, listEstablishments } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveServicePeriod } from "@/lib/services/finance/sales-settings";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { deleteEstablishment, previewEstablishmentDeletion } from "@/lib/services/account/establishment-deletion";
import { loadAccessContext } from "@/lib/services/core/access";
import { createUser } from "@/lib/services/core/auth";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { formStamp, registerRestaurant } from "@/lib/services/account/signup";
import { seal } from "@/lib/auth/secret-box";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { addDocument } from "@/lib/services/finance/business-docs";
import { saveRegulatoryProfile, setComplianceItem } from "@/lib/services/compliance/compliance";
import { canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { createTablet } from "@/lib/services/account/tablets";
import { tabletPersonEmail } from "@/lib/services/account/tablet-people";
import { insertUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase, markArchivesTaken } from "./helpers";

// REG-013 : archive marquée comme prise avant chaque test (organisations créées dans les tests comprises).
beforeEach(markArchivesTaken);

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, estB: string, sup: string, memberUser: string;
const now = new Date("2026-11-28T09:30:00Z");
const line = (label: string, price: string) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

/** Remplit un établissement : ventes, facture, salarié (contrat + avenant), planning, HACCP, inventaire validé. */
async function fill(ctx: typeof A.ctx, est: string, tag: string) {
  await importSalesFile(ctx, {
    establishmentId: est,
    fileName: `${tag}.csv`,
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      `2026-11-03;${tag}1;Cuisine;110,00;10;2`,
      `2026-11-04;${tag}2;Cuisine;220,00;10;4`,
    ].join("\n"),
    today: "2026-11-29",
  });
  // Format v2 : un article payé avec deux moyens (lignes de paiement) et un horaire de service.
  const v2 = await importSalesFile(ctx, {
    establishmentId: est,
    fileName: `${tag}-v2.csv`,
    content: [
      "type_ligne;date;heure;reference;produit;montant_ttc;taux_tva;mode_paiement",
      `article;2026-11-05;12:30;${tag}3;Plat;30,00;10;`,
      `paiement;2026-11-05;;${tag}3;;20,00;;CB`,
      `paiement;2026-11-05;;${tag}3;;10,00;;Espèces`,
    ].join("\n"),
    today: "2026-11-29",
  });
  if (!v2.ok) throw new Error(JSON.stringify(v2.errors));
  await saveServicePeriod(ctx, est, { name: "Midi", start: "11:00", end: "15:00" });
  await createInvoice(ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: `F-${tag}`,
    invoiceDate: "2026-11-02",
    lines: [line("Beurre", "8.00")],
  });
  const emp = (
    await createEmployee(ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: `Exemple${tag}`,
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Commis", weeklyHours: "39", hourlyRateGross: "13" },
    })
  ).id;
  const [c0] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  await addContract(ctx, emp, {
    kind: "cdi",
    startDate: "2026-06-01",
    position: "Commis",
    weeklyHours: "35",
    hourlyRateGross: "13",
    amendsId: c0!.id,
    retroReason: "Avenant saisi après coup (test)",
  });
  await createShift(ctx, {
    establishmentId: est,
    employeeId: emp,
    date: "2026-11-30",
    startTime: "09:00",
    endTime: "15:00",
    breakMinutes: "30",
    tag: "Matin",
  });
  await savePayrollParameters(ctx, {
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "42",
    sourceNote: "Taux fictif",
  });
  const frigo = (
    await saveEquipment(ctx, null, {
      establishmentId: est,
      name: `Frigo ${tag}`,
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
  await recordTemperatures(ctx, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "3" }] });
  await createReceptionControl(
    ctx,
    {
      establishmentId: est,
      supplierId: sup,
      truckTemperature: "2",
      vehicleClean: true,
      decision: "accepte",
      lines: [{ label: "Farine", category: "ambiant" }],
    },
    now,
  );
  const beurre = (await listItems(ctx)).find((i) => i.name === "Beurre")!.id;
  const inv = (await createInventory(ctx, { establishmentId: est, countDate: "2026-11-15" })).id;
  await saveInventoryCounts(ctx, inv, [{ itemId: beurre, quantity: "2" }]);
  await validateInventory(ctx, inv);
  // Conformité (v0.86) : profil réglementaire et obligation « vérifiée » avec son justificatif (document en restrict).
  await saveRegulatoryProfile(ctx, est, { terrace: "oui", seatingCapacity: "40" });
  const proof = await addDocument(
    ctx,
    { establishmentId: est, category: "controle", title: `Contrôle ${tag} (fictif)` },
    null,
  );
  await setComplianceItem(ctx, {
    establishmentId: est,
    obligationCode: "SEC-VERIFICATIONS",
    status: "verifie",
    documentId: proof,
  });
}

const countFor = async (est: string) => {
  const tables = [
    "sales_import_batches",
    "sales_entries",
    "sales_payments",
    "sales_service_periods",
    "purchase_invoices",
    "employees",
    "shifts",
    "equipment",
    "temperature_readings",
    "reception_controls",
    "inventories",
    "establishment_regulatory_profiles",
    "compliance_items",
    "business_documents",
  ];
  const out: Record<string, number> = {};
  for (const t of tables)
    out[t] = Number(
      (
        (await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${t} WHERE establishment_id = '${est}'`)))
          .rows[0] as { n: number }
      ).n,
    );
  return out;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Lyon" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Voisin Nice" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  await fill(A.ctx, paris, "P");
  await fill(A.ctx, lyon, "L");
  // Un membre limité aux deux établissements.
  memberUser = await createUser({
    email: "chef-groupe@test.local",
    displayName: "Chef",
    password: "MotDePasseTest-123",
  });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId: memberUser, organizationId: A.ctx.organizationId, role: "manager", allEstablishments: false })
    .returning();
  await db.insert(schema.membershipEstablishments).values([
    { membershipId: m!.id, establishmentId: paris },
    { membershipId: m!.id, establishmentId: lyon },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("Plusieurs établissements", () => {
  it("le propriétaire d'un compte tout juste inscrit peut ajouter un 2e établissement", async () => {
    // Boîte d'envoi de la plateforme (l'e-mail reste dans la file, rien ne part).
    const P = await makeTenant("Plateforme");
    await db.insert(schema.integrationConnections).values({
      organizationId: P.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: {
        address: "altair.plateforme@example.com",
        senderName: "ALTAIR",
        appUrl: "https://altair.example",
      },
    });
    await db
      .update(schema.platformSettings)
      .set({ mailOrganizationId: P.ctx.organizationId })
      .where(eq(schema.platformSettings.id, 1));
    const r = await registerRestaurant(
      {
        companyName: "Nouveau Resto SAS",
        establishmentName: "Resto Centre",
        city: "Lille",
        firstName: "Ana",
        lastName: "Neuve",
        email: "ana.neuve@test.local",
        password: "MonRestaurant-2026",
        acceptTerms: true,
      },
      { ip: "203.0.113.9", userAgent: "vitest" },
      { stamp: formStamp(Date.now() - 10_000, "203.0.113.9"), honeypot: "" },
    );
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const orgId = (r as { organizationId: string }).organizationId;
    const userId = (await db.select().from(schema.memberships).where(eq(schema.memberships.organizationId, orgId)))[0]!
      .userId;
    const ctx = (await loadAccessContext(userId, orgId))!;
    expect(ctx.role).toBe("owner");
    const [company] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, orgId));
    await createEstablishment(ctx, { companyId: company!.id, name: "Resto Gare", city: "Lille" });
    expect((await listEstablishments(ctx)).map((x) => x.e.name)).toEqual(["Resto Centre", "Resto Gare"]);
  });

  it("un compte limité à certains établissements voit aussitôt celui qu'il crée", async () => {
    const [m] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, A.userId));
    const admin = { ...A.ctx, role: "admin" as const, establishmentIds: [paris] };
    await db.update(schema.memberships).set({ allEstablishments: false }).where(eq(schema.memberships.id, m!.id));
    const [co] = await db
      .select()
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.ctx.organizationId));
    const e = await createEstablishment(admin, { companyId: co!.id, name: "Bistrot Test Accès" });
    const ctx = (await loadAccessContext(A.userId, A.ctx.organizationId))!;
    expect(ctx.establishmentIds).toContain(e.id);
    await db.update(schema.memberships).set({ allEstablishments: true }).where(eq(schema.memberships.id, m!.id));
    // Ce 3e établissement vide est supprimé tout de suite (aucune donnée : seule sa fiche).
    const p = await previewEstablishmentDeletion(A.ctx, e.id);
    expect(p).toMatchObject({ isLast: false, total: 0, blockers: [] });
    // Prénom d'un salarié sur le compte de la tablette : effacé avec elle, celui de l'autre restaurant reste (C14-130).
    const onTablet = async (establishmentId: string) => {
      const t = await createTablet(A.ctx, { establishmentId, mode: "haccp", name: "Cuisine" });
      const u = await insertUser(db, {
        email: tabletPersonEmail(t.id, crypto.randomUUID()),
        displayName: "Tom F. · Tablette HACCP Cuisine",
        disabled: true,
        createdByOrganizationId: A.ctx.organizationId,
      });
      return async () =>
        (await db.select({ n: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, u.id)))[0]!.n;
    };
    const gone = await onTablet(e.id);
    const kept = await onTablet(lyon);
    await deleteEstablishment(A.ctx, { establishmentId: e.id, confirmName: "Bistrot Test Accès" });
    expect(await gone()).toBe("Compte supprimé");
    expect(await kept()).toMatch(/^Tom F\./);
  });
});

describe("Suppression d'un établissement", () => {
  it("aperçu : liste ce qui sera effacé, par thème", async () => {
    const p = await previewEstablishmentDeletion(A.ctx, paris);
    expect(p.isLast).toBe(false);
    const g = Object.fromEntries(
      p.groups.map((x) => [x.key, Object.fromEntries(x.items.map((i) => [i.table, i.count]))]),
    );
    expect(g.sales).toMatchObject({
      sales_import_batches: 2,
      sales_entries: 3,
      sales_payments: 2,
      sales_service_periods: 1,
    });
    expect(g.purchases).toMatchObject({ purchase_invoices: 1, purchase_invoice_lines: 1 });
    expect(g.team).toMatchObject({ employees: 1, employee_contracts: 2, shifts: 1, payroll_parameters: 1 });
    expect(g.haccp).toMatchObject({ equipment: 1, temperature_readings: 1, reception_controls: 1 });
    expect(g.stock).toMatchObject({ inventories: 1, inventory_lines: 1 });
    expect(g.compliance).toMatchObject({ establishment_regulatory_profiles: 1, compliance_items: 1 });
    expect(p.accessesRemoved).toBe(1);
    // L'aperçu ne modifie rien.
    expect((await countFor(paris)).sales_entries).toBe(3);
  });

  it("propriétaire seulement, et jamais une autre organisation", async () => {
    await expect(
      deleteEstablishment({ ...A.ctx, role: "admin" }, { establishmentId: paris, confirmName: "Bistrot Paris" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(previewEstablishmentDeletion({ ...A.ctx, role: "director" }, paris)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(deleteEstablishment(B.ctx, { establishmentId: paris, confirmName: "Bistrot Paris" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(previewEstablishmentDeletion(B.ctx, paris)).rejects.toThrow(PermissionDeniedError);
    expect((await countFor(paris)).employees).toBe(1);
  });

  it("refuse si le nom retapé n'est pas exact", async () => {
    await expect(deleteEstablishment(A.ctx, { establishmentId: paris, confirmName: "bistrot paris" })).rejects.toThrow(
      /retapez exactement/,
    );
    await expect(deleteEstablishment(A.ctx, { establishmentId: paris, confirmName: "" })).rejects.toThrow(
      /retapez exactement/,
    );
  });

  it("efface toutes les données de l'établissement, garde celles de l'autre, garde les comptes et le journal", async () => {
    const lyonBefore = await countFor(lyon);
    const r = await deleteEstablishment(A.ctx, { establishmentId: paris, confirmName: "Bistrot Paris" });
    expect(r.total).toBeGreaterThan(10);
    expect(Object.values(await countFor(paris)).every((n) => n === 0)).toBe(true);
    expect(await countFor(lyon)).toEqual(lyonBefore);
    expect(Object.values(lyonBefore).every((n) => n > 0)).toBe(true);
    expect(await db.select().from(schema.establishments).where(eq(schema.establishments.id, paris))).toHaveLength(0);
    // Les gardes « ajout seul » restent actives en dehors de la suppression.
    await expect(
      db.delete(schema.temperatureReadings).where(eq(schema.temperatureReadings.establishmentId, lyon)),
    ).rejects.toThrow();
    // Le membre garde son compte et son accès à Lyon.
    const ctx = (await loadAccessContext(memberUser, A.ctx.organizationId))!;
    expect(ctx.establishmentIds).toEqual([lyon]);
    expect(await db.select().from(schema.users).where(eq(schema.users.id, memberUser))).toHaveLength(1);
    // Audit avec les nombres ; l'organisation voisine est intacte.
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "establishment.delete"), eq(schema.auditLog.entityId, paris)));
    expect(a!.organizationId).toBe(A.ctx.organizationId);
    expect(a!.after).toMatchObject({
      counts: { sales_entries: 3, sales_payments: 2, employees: 1, temperature_readings: 1 },
    });
    expect(await db.select().from(schema.establishments).where(eq(schema.establishments.id, estB))).toHaveLength(1);
  });

  it("signale le dernier établissement à l'écran de confirmation (la suppression reste possible)", async () => {
    const p = await previewEstablishmentDeletion(A.ctx, lyon);
    expect(p).toMatchObject({ isLast: true, blockers: [] });
    await expect(deleteEstablishment(A.ctx, { establishmentId: lyon, confirmName: "bistrot lyon" })).rejects.toThrow(
      /retapez exactement/,
    );
    expect((await countFor(lyon)).employees).toBe(1);
  });

  it("propriétaire limité à certains établissements : refusé", async () => {
    await expect(previewEstablishmentDeletion({ ...A.ctx, establishmentIds: [lyon] }, lyon)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("super-administrateur de la plateforme : supprime dans SON organisation de test (quel que soit son rôle), jamais dans une organisation cliente, une autre organisation ni le dernier", async () => {
    const userId = await createUser({
      email: "fondateur@test.local",
      displayName: "Fondateur",
      password: "MotDePasseTest-123",
    });
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, userId));
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId: A.ctx.organizationId, role: "staff", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: lyon });
    const admin = (await loadAccessContext(userId, A.ctx.organizationId))!;
    expect(admin).toMatchObject({ role: "staff", establishmentIds: [lyon] });
    const [co] = await db
      .select()
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.ctx.organizationId));
    const extra = (await createEstablishment(A.ctx, { companyId: co!.id, name: "Bistrot Fondateur" })).id;
    // Organisation cliente (production) qui l'invite comme employé pour l'assistance : aucun droit de suppression.
    expect(await canDeleteStructure(admin)).toBe(false);
    await expect(previewEstablishmentDeletion(admin, extra)).rejects.toThrow(PermissionDeniedError);
    await expect(previewEstablishmentDeletion(admin, lyon)).rejects.toThrow(PermissionDeniedError);
    await expect(
      deleteEstablishment(admin, { establishmentId: extra, confirmName: "Bistrot Fondateur" }),
    ).rejects.toThrow(PermissionDeniedError);
    expect(await db.select().from(schema.establishments).where(eq(schema.establishments.id, extra))).toHaveLength(1);
    // Organisation de démonstration : pas davantage.
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect(await canDeleteStructure(admin)).toBe(false);
    // Organisation de test (la société « TEST » qui exploite ALTAIR) : droits de propriétaire.
    await db
      .update(schema.organizations)
      .set({ isDemo: false, isTest: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect(await canDeleteStructure(admin)).toBe(true);
    // Hors de son périmètre d'accès, mais dans son organisation : autorisé.
    expect((await previewEstablishmentDeletion(admin, extra)).isLast).toBe(false);
    // Autre organisation : refusé.
    await expect(previewEstablishmentDeletion(admin, estB)).rejects.toThrow(PermissionDeniedError);
    await expect(deleteEstablishment(admin, { establishmentId: estB, confirmName: "Voisin Nice" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(
      deleteEstablishment(admin, { establishmentId: extra, confirmName: "bistrot fondateur" }),
    ).rejects.toThrow(/retapez exactement/);
    await deleteEstablishment(admin, { establishmentId: extra, confirmName: "Bistrot Fondateur" });
    expect(await db.select().from(schema.establishments).where(eq(schema.establishments.id, extra))).toHaveLength(0);
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "establishment.delete"), eq(schema.auditLog.entityId, extra)));
    expect(a).toMatchObject({ organizationId: A.ctx.organizationId, userId });
    // Le dernier établissement peut aussi être supprimé (v0.156) : le compte reste, sans établissement.
    expect((await previewEstablishmentDeletion(admin, lyon)).isLast).toBe(true);
    await deleteEstablishment(admin, { establishmentId: lyon, confirmName: "Bistrot Lyon" });
    expect(
      await db
        .select()
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    expect(Object.values(await countFor(lyon)).every((n) => n === 0)).toBe(true);
    expect(
      await db.select().from(schema.memberships).where(eq(schema.memberships.organizationId, A.ctx.organizationId)),
    ).not.toHaveLength(0);
    expect(await db.select().from(schema.establishments).where(eq(schema.establishments.id, estB))).toHaveLength(1);
    await db
      .update(schema.organizations)
      .set({ isTest: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
  });
});
