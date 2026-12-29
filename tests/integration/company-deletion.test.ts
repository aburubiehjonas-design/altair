import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, createHolding, deleteHolding } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile } from "@/lib/services/finance/sales";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { cancelTransfer, createTransfer } from "@/lib/services/purchasing/stock-transfers";
import { deleteCompany, previewCompanyDeletion } from "@/lib/services/account/company-deletion";
import { loadAccessContext } from "@/lib/services/core/access";
import { createUser } from "@/lib/services/core/auth";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { canDeleteHolding, canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { seal } from "@/lib/auth/secret-box";
import { addDocument } from "@/lib/services/finance/business-docs";
import { saveRegulatoryProfile, setComplianceItem } from "@/lib/services/compliance/compliance";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { savePosting } from "@/lib/services/compliance/compliance-postings";
import { createInspectionShare } from "@/lib/services/compliance/compliance-share";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { makeTenant, resetTestDatabase, markArchivesTaken } from "./helpers";

// REG-013 : archive marquée comme prise avant chaque test (organisations créées dans les tests comprises).
beforeEach(markArchivesTaken);

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let X: string, Y: string, paris: string, lyon: string, nice: string, estB: string, sup: string, beurre: string;
let parisMember: string, niceMember: string;
const line = (label: string, price: string) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

/** Remplit un établissement : ventes, facture, salarié (contrat + avenant), planning, HACCP, inventaire validé, conformité. */
async function fill(ctx: typeof A.ctx, est: string, supplier: string, tag: string) {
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
  await createInvoice(ctx, {
    establishmentId: est,
    supplierId: supplier,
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
  const item = (await listItems(ctx)).find((i) => i.name === "Beurre")!.id;
  const inv = (await createInventory(ctx, { establishmentId: est, countDate: "2026-11-15" })).id;
  await saveInventoryCounts(ctx, inv, [{ itemId: item, quantity: "2" }]);
  await validateInventory(ctx, inv);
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
  // Tables des v0.91 à v0.96 : lot DLC, DUERP (version publiée en ajout seul), affichage, lien contrôleur.
  await addExpiryLot(ctx, {
    establishmentId: est,
    itemId: item,
    kind: "dlc",
    expiresOn: "2026-12-10",
    receivedOn: "2026-11-20",
    quantity: "1",
  });
  const unit = await saveDuerpUnit(ctx, { establishmentId: est, name: `Cuisine ${tag}`, headcount: "2" });
  await saveDuerpRisk(ctx, {
    unitId: unit.id,
    hazard: "coupure",
    situation: "Découpe des légumes",
    gravity: 2,
    probability: 2,
  });
  await publishDuerp(ctx, est, { note: "Création", authorName: "Test" });
  await savePosting(ctx, {
    establishmentId: est,
    code: "mediation",
    values: { mediateur: "Médiateur fictif" },
    location: "Comptoir",
  });
  await createInspectionShare(ctx, {
    establishmentId: est,
    inspector: "commission_securite",
    hours: 4,
    label: null,
    authorName: "Test",
  });
}

const TABLES = [
  "sales_import_batches",
  "sales_entries",
  "sales_payments",
  "purchase_invoices",
  "employees",
  "shifts",
  "equipment",
  "temperature_readings",
  "inventories",
  "establishment_regulatory_profiles",
  "compliance_items",
  "business_documents",
  "integration_connections",
  "stock_expiry_lots",
  "duerp_units",
  "duerp_risks",
  "duerp_versions",
  "posting_records",
  "inspection_shares",
];
const countFor = async (est: string) => {
  const out: Record<string, number> = {};
  for (const t of TABLES)
    out[t] = Number(
      (
        (await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${t} WHERE establishment_id = '${est}'`)))
          .rows[0] as { n: number }
      ).n,
    );
  return out;
};
const companyCount = async (id: string) =>
  (await db.select().from(schema.companies).where(eq(schema.companies.id, id))).length;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  B = await makeTenant("Voisin");
  X = (await createCompany(A.ctx, { legalName: "Bistrots X SAS" })).id;
  Y = (await createCompany(A.ctx, { legalName: "Holding Y" })).id;
  paris = (await createEstablishment(A.ctx, { companyId: X, name: "Bistrot Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: X, name: "Bistrot Lyon" })).id;
  nice = (await createEstablishment(A.ctx, { companyId: Y, name: "Bistrot Nice" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Voisin Nice" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  const supB = (await createSupplier(B.ctx, { name: "Grossiste B" })).id;
  await fill(A.ctx, paris, sup, "P");
  await fill(A.ctx, lyon, sup, "L");
  await fill(A.ctx, nice, sup, "N");
  await fill(B.ctx, estB, supB, "B");
  beurre = (await listItems(A.ctx)).find((i) => i.name === "Beurre")!.id;
  // Transfert interne à la société X (Paris → Lyon) : effacé avec elle, ne bloque pas.
  await createTransfer(A.ctx, {
    fromEstablishmentId: paris,
    toEstablishmentId: lyon,
    transferDate: "2026-11-20",
    allowBeyondStock: true,
    lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
  });
  // Connexion Pennylane (jeton chiffré) sur Paris.
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    establishmentId: paris,
    provider: "pennylane",
    status: "connected",
    secretEnc: seal("jeton-pennylane-fictif-123456"),
  });
  // Participation : Y détient 60 % de X.
  await createHolding(A.ctx, { parentCompanyId: Y, childCompanyId: X, ownershipPct: "60" });
  // Membres limités : l'un à Paris, l'autre à Nice.
  parisMember = await createUser({
    email: "chef-paris@test.local",
    displayName: "Chef Paris",
    password: "MotDePasseTest-123",
  });
  niceMember = await createUser({
    email: "chef-nice@test.local",
    displayName: "Chef Nice",
    password: "MotDePasseTest-123",
  });
  for (const [u, e] of [
    [parisMember, paris],
    [niceMember, nice],
  ] as const) {
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId: u, organizationId: A.ctx.organizationId, role: "manager", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: e });
  }
});
afterAll(async () => {
  await pool.end();
});

describe("Suppression d'une société", () => {
  it("aperçu : société, établissements, participation et données par thème, sans rien modifier", async () => {
    const p = await previewCompanyDeletion(A.ctx, X);
    expect(p.isLast).toBe(false);
    expect(p.blockers).toEqual([]);
    expect(p.establishments.map((e) => e.name)).toEqual(["Bistrot Lyon", "Bistrot Paris"]);
    expect(p.holdings).toEqual([{ direction: "détenue par", otherName: "Holding Y", pct: "60" }]);
    const g = Object.fromEntries(
      p.groups.map((x) => [x.key, Object.fromEntries(x.items.map((i) => [i.table, i.count]))]),
    );
    expect(g.structure).toMatchObject({ companies: 1, company_holdings: 1, establishments: 2 });
    expect(g.sales).toMatchObject({ sales_entries: 2, sales_payments: 4 });
    expect(g.team).toMatchObject({ employees: 2, employee_contracts: 4 });
    expect(g.stock).toMatchObject({ inventories: 2, stock_transfers: 1 });
    expect(g.bank).toMatchObject({ integration_connections: 1 });
    expect(g.compliance).toMatchObject({
      duerp_units: 2,
      duerp_risks: 2,
      duerp_versions: 2,
      posting_records: 2,
      inspection_shares: 2,
    });
    expect(p.accessesRemoved).toBe(1);
    expect(p.membersLosingAllAccess).toBe(1);
    expect((await countFor(paris)).sales_entries).toBe(1);
    expect(await companyCount(X)).toBe(1);
  });

  it("propriétaire avec accès complet seulement, jamais une autre organisation", async () => {
    await expect(
      deleteCompany({ ...A.ctx, role: "admin" }, { companyId: X, confirmName: "Bistrots X SAS" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(previewCompanyDeletion({ ...A.ctx, role: "director" }, X)).rejects.toThrow(PermissionDeniedError);
    await expect(
      deleteCompany({ ...A.ctx, establishmentIds: [paris] }, { companyId: X, confirmName: "Bistrots X SAS" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(previewCompanyDeletion(B.ctx, X)).rejects.toThrow(PermissionDeniedError);
    await expect(deleteCompany(B.ctx, { companyId: X, confirmName: "Bistrots X SAS" })).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(await companyCount(X)).toBe(1);
  });

  it("refuse si le nom retapé n'est pas exact", async () => {
    for (const confirmName of ["x", "bistrots x sas", ""]) {
      await expect(deleteCompany(A.ctx, { companyId: X, confirmName })).rejects.toThrow(/retapez exactement/);
    }
    expect(await companyCount(X)).toBe(1);
    expect((await countFor(lyon)).employees).toBe(1);
  });

  it("refuse tant qu'un transfert de stock relie un établissement de la société à une autre société (rien n'est effacé)", async () => {
    const t = await createTransfer(A.ctx, {
      fromEstablishmentId: lyon,
      toEstablishmentId: nice,
      transferDate: "2026-11-21",
      allowBeyondStock: true,
      lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
    });
    const p = await previewCompanyDeletion(A.ctx, X);
    expect(p.blockers.join(" ")).toMatch(/transferts de stock/);
    await expect(deleteCompany(A.ctx, { companyId: X, confirmName: "Bistrots X SAS" })).rejects.toThrow(
      /Rien n'a été effacé/,
    );
    expect(await companyCount(X)).toBe(1);
    expect((await countFor(paris)).employees).toBe(1);
    // Pour la suite : le transfert annulé reste un mouvement figé, on l'efface ici directement (garde levée pour Lyon et Nice).
    await cancelTransfer(A.ctx, (t as { id: string }).id, "Erreur de saisie");
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('altair.purge_establishment', ${`${lyon},${nice}`}, true)`);
      await tx.delete(schema.stockTransfers).where(eq(schema.stockTransfers.id, (t as { id: string }).id));
    });
    expect((await previewCompanyDeletion(A.ctx, X)).blockers).toEqual([]);
  });

  it("efface la société, ses établissements et toutes leurs données ; garde l'autre société, l'autre organisation, les comptes et le journal", async () => {
    const niceBefore = await countFor(nice);
    const bBefore = await countFor(estB);
    const r = await deleteCompany(A.ctx, { companyId: X, confirmName: " Bistrots X SAS " });
    expect(r).toMatchObject({ legalName: "Bistrots X SAS", establishments: 2 });
    // Le propriétaire est prévenu, avec le nom des restaurants effacés (C07-055).
    const [told] = await db
      .select({ body: schema.notifications.body })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "societe_supprimee"));
    expect(told?.body).toContain("Restaurants effacés avec elle");
    expect(r.total).toBeGreaterThan(20);
    for (const est of [paris, lyon]) expect(Object.values(await countFor(est)).every((n) => n === 0)).toBe(true);
    expect(await companyCount(X)).toBe(0);
    expect(
      await db
        .select()
        .from(schema.establishments)
        .where(inArray(schema.establishments.id, [paris, lyon])),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.companyHoldings)
        .where(eq(schema.companyHoldings.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.stockTransfers)
        .where(eq(schema.stockTransfers.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    // L'autre société et l'autre organisation sont intactes.
    expect(await companyCount(Y)).toBe(1);
    expect(await countFor(nice)).toEqual(niceBefore);
    expect(await countFor(estB)).toEqual(bBefore);
    expect(
      Object.entries(niceBefore)
        .filter(([t]) => t !== "integration_connections")
        .every(([, n]) => n > 0),
    ).toBe(true);
    // Comptes conservés ; le membre de Nice garde son accès, celui de Paris n'en a plus.
    expect(
      await db
        .select()
        .from(schema.users)
        .where(inArray(schema.users.id, [parisMember, niceMember])),
    ).toHaveLength(2);
    expect((await loadAccessContext(niceMember, A.ctx.organizationId))?.establishmentIds).toEqual([nice]);
    // Audit : une ligne pour la société (avec les nombres) et une par établissement.
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "company.delete"), eq(schema.auditLog.entityId, X)));
    expect(a!.organizationId).toBe(A.ctx.organizationId);
    expect(a!.before).toMatchObject({ legalName: "Bistrots X SAS", establishments: ["Bistrot Lyon", "Bistrot Paris"] });
    expect(a!.after).toMatchObject({
      counts: {
        companies: 1,
        company_holdings: 1,
        establishments: 2,
        sales_entries: 2,
        employees: 2,
        integration_connections: 1,
      },
    });
    const estAudits = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "establishment.delete"), inArray(schema.auditLog.entityId, [paris, lyon])));
    expect(estAudits).toHaveLength(2);
    expect(estAudits.every((x) => (x.after as { via?: string }).via === "company.delete")).toBe(true);
    // Les gardes « ajout seul » restent actives en dehors de la suppression.
    await expect(
      db.delete(schema.temperatureReadings).where(eq(schema.temperatureReadings.establishmentId, nice)),
    ).rejects.toThrow();
    await expect(
      db.delete(schema.duerpVersions).where(eq(schema.duerpVersions.establishmentId, nice)),
    ).rejects.toThrow();
  });

  it("signale la dernière société (et celle qui porte tous les établissements) sans la bloquer ; accepte une société vide", async () => {
    const p = await previewCompanyDeletion(A.ctx, Y);
    expect(p).toMatchObject({ isLast: true, blockers: [] });
    const Z = (await createCompany(A.ctx, { legalName: "Société Vide" })).id;
    expect((await previewCompanyDeletion(A.ctx, Y)).isLast).toBe(true);
    const pz = await previewCompanyDeletion(A.ctx, Z);
    expect(pz).toMatchObject({ isLast: false, establishments: [], blockers: [] });
    await deleteCompany(A.ctx, { companyId: Z, confirmName: "Société Vide" });
    expect(await companyCount(Z)).toBe(0);
    expect(await companyCount(Y)).toBe(1);
    expect((await countFor(nice)).employees).toBe(1);
  });
});

describe("Super-administrateur de la plateforme et participations", () => {
  let admin: AccessContext;
  beforeAll(async () => {
    // Le fondateur : super-administrateur, membre de l'organisation avec un rôle quelconque et un accès limité.
    const userId = await createUser({
      email: "fondateur@test.local",
      displayName: "Fondateur",
      password: "MotDePasseTest-123",
    });
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, userId));
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId: A.ctx.organizationId, role: "manager", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: nice });
    admin = { userId, organizationId: A.ctx.organizationId, role: "manager", establishmentIds: [nice] };
  });
  afterAll(async () => {
    await db
      .update(schema.organizations)
      .set({ isTest: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
  });

  it("organisation cliente (production) qui l'invite comme gérant ou employé : aucun droit de suppression", async () => {
    const T = (await createCompany(A.ctx, { legalName: "Société Cliente" })).id;
    const Q = (await createCompany(A.ctx, { legalName: "Filiale Cliente" })).id;
    const h = await createHolding(A.ctx, { parentCompanyId: T, childCompanyId: Q, ownershipPct: "40" });
    for (const role of ["manager", "staff"] as const) {
      const c = { ...admin, role };
      expect(await canDeleteStructure(c)).toBe(false);
      expect(await canDeleteHolding(c)).toBe(false);
      await expect(previewCompanyDeletion(c, T)).rejects.toThrow(PermissionDeniedError);
      await expect(deleteCompany(c, { companyId: T, confirmName: "Société Cliente" })).rejects.toThrow(
        PermissionDeniedError,
      );
      await expect(deleteHolding(c, h.id)).rejects.toThrow(PermissionDeniedError);
    }
    expect(await companyCount(T)).toBe(1);
    expect(await db.select().from(schema.companyHoldings).where(eq(schema.companyHoldings.id, h.id))).toHaveLength(1);
    await deleteHolding(A.ctx, h.id);
    await deleteCompany(A.ctx, { companyId: T, confirmName: "Société Cliente" });
    await deleteCompany(A.ctx, { companyId: Q, confirmName: "Filiale Cliente" });
    // À partir d'ici, l'organisation A est l'organisation de test du fondateur (is_test).
    await db
      .update(schema.organizations)
      .set({ isTest: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
  });

  it("le super-administrateur supprime une société de SON organisation de test, jamais d'une autre", async () => {
    expect(await canDeleteStructure(admin)).toBe(true);
    const W = (await createCompany(A.ctx, { legalName: "Société Fondateur" })).id;
    const coB = (await createCompany(B.ctx, { legalName: "Société B à garder" })).id;
    await expect(previewCompanyDeletion(admin, coB)).rejects.toThrow(PermissionDeniedError);
    await expect(deleteCompany(admin, { companyId: coB, confirmName: "Société B à garder" })).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(await companyCount(coB)).toBe(1);
    await expect(deleteCompany(admin, { companyId: W, confirmName: "Societe Fondateur" })).rejects.toThrow(
      /retapez exactement/,
    );
    await deleteCompany(admin, { companyId: W, confirmName: "Société Fondateur" });
    expect(await companyCount(W)).toBe(0);
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "company.delete"), eq(schema.auditLog.entityId, W)));
    expect(a).toMatchObject({ organizationId: A.ctx.organizationId, userId: admin.userId });
    // Le même compte sans le drapeau plateforme n'a plus ce droit.
    await db.update(schema.users).set({ platformAdmin: false }).where(eq(schema.users.id, admin.userId));
    const V = (await createCompany(A.ctx, { legalName: "Société V" })).id;
    await expect(deleteCompany(admin, { companyId: V, confirmName: "Société V" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
    await deleteCompany(admin, { companyId: V, confirmName: "Société V" });
  });

  it("retire une participation : propriétaire, administrateur avec accès complet et super-administrateur ; jamais une autre organisation", async () => {
    const P1 = (await createCompany(A.ctx, { legalName: "Filiale 1" })).id;
    const P2 = (await createCompany(A.ctx, { legalName: "Filiale 2" })).id;
    const h1 = await createHolding(A.ctx, { parentCompanyId: Y, childCompanyId: P1, ownershipPct: "100" });
    const h2 = await createHolding(A.ctx, { parentCompanyId: Y, childCompanyId: P2, ownershipPct: "51,5" });
    const h3 = await createHolding(A.ctx, { parentCompanyId: P1, childCompanyId: P2, ownershipPct: "10" });
    const exists = async (id: string) =>
      (await db.select().from(schema.companyHoldings).where(eq(schema.companyHoldings.id, id))).length === 1;
    // Refus : directeur, administrateur limité, autre organisation (même propriétaire d'une autre organisation).
    expect(await canDeleteHolding({ ...A.ctx, role: "director" })).toBe(false);
    await expect(deleteHolding({ ...A.ctx, role: "director" }, h1.id)).rejects.toThrow(PermissionDeniedError);
    await expect(deleteHolding({ ...A.ctx, role: "admin", establishmentIds: [nice] }, h1.id)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(deleteHolding(B.ctx, h1.id)).rejects.toThrow(/introuvable/);
    await expect(deleteHolding(A.ctx, "pas-un-uuid")).rejects.toThrow(/introuvable/);
    expect(await exists(h1.id)).toBe(true);
    // Administrateur avec accès complet (même droit que pour la créer).
    await deleteHolding({ ...A.ctx, role: "admin" }, h1.id);
    expect(await exists(h1.id)).toBe(false);
    // Super-administrateur (rôle « Gérant », accès limité) dans son organisation de test.
    await deleteHolding(admin, h2.id);
    expect(await exists(h2.id)).toBe(false);
    // Propriétaire.
    await deleteHolding(A.ctx, h3.id);
    expect(await exists(h3.id)).toBe(false);
    // Les sociétés restent ; audit avec la participation retirée.
    expect(await companyCount(P1)).toBe(1);
    expect(await companyCount(P2)).toBe(1);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.action, "holding.delete"), inArray(schema.auditLog.entityId, [h1.id, h2.id, h3.id])),
      );
    expect(audits).toHaveLength(3);
    const a2 = audits.find((x) => x.entityId === h2.id)!;
    expect(a2).toMatchObject({ organizationId: A.ctx.organizationId, userId: admin.userId });
    expect(a2.before).toMatchObject({ parentName: "Holding Y", childName: "Filiale 2", ownershipPct: "51.5000" });
  });

  it("supprime aussi la dernière société et son dernier établissement (v0.156) : le compte reste, vide", async () => {
    const companies = await db
      .select({ id: schema.companies.id, name: schema.companies.legalName })
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.ctx.organizationId));
    for (const c of companies.filter((c) => c.id !== Y))
      await deleteCompany(A.ctx, { companyId: c.id, confirmName: c.name });
    const p = await previewCompanyDeletion(admin, Y);
    expect(p).toMatchObject({ isLast: true, blockers: [] });
    expect(p.establishments.map((e) => e.id)).toContain(nice);
    await expect(deleteCompany(admin, { companyId: Y, confirmName: "holding y" })).rejects.toThrow(
      /retapez exactement/,
    );
    await deleteCompany(admin, { companyId: Y, confirmName: "Holding Y" });
    expect(await companyCount(Y)).toBe(0);
    expect(
      await db
        .select()
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    expect(Object.values(await countFor(nice)).every((n) => n === 0)).toBe(true);
    // Le compte et l'organisation voisine restent.
    expect(
      await db.select().from(schema.organizations).where(eq(schema.organizations.id, A.ctx.organizationId)),
    ).toHaveLength(1);
    expect(
      await db.select().from(schema.memberships).where(eq(schema.memberships.organizationId, A.ctx.organizationId)),
    ).not.toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, B.ctx.organizationId)),
    ).not.toHaveLength(0);
    // Il peut recréer une société et un établissement.
    const N = (await createCompany(A.ctx, { legalName: "Nouvelle société" })).id;
    expect(await companyCount(N)).toBe(1);
  });
});
