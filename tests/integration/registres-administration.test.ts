import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addDocument } from "@/lib/services/finance/business-docs";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { cancelRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { listRegister, registersSummary, vigilanceOverview } from "@/lib/services/compliance/registers-lecture";
import {
  assetLinkCandidates,
  assetSuggestions,
  createAsset,
  disposeAsset,
  linkAssetDocument,
  listAssets,
  unlinkAssetDocument,
} from "@/lib/services/finance/fixed-assets";
import { listCustomerInvoices } from "@/lib/services/finance/customer-invoices";
import { decidePennylaneMatch } from "@/lib/services/finance/pennylane-matches";
import { closePeriod } from "@/lib/services/finance/period-close";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { createExpense } from "@/lib/services/finance/expenses";
import { Money } from "@/lib/finance";
import { adminCalendar, saveCalendarSettings } from "@/lib/services/finance/admin-calendar";
import { saveCashSettings } from "@/lib/services/finance/cash-position";
import {
  cancelDishCheck,
  dishStats,
  dishTargets,
  listDishChecks,
  recordDishCheck,
  setDishTarget,
} from "@/lib/services/compliance/dish-quality";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import {
  addToWaitlist,
  convertWaitlist,
  listWaitlist,
  removeFromWaitlist,
  setWaitlistAutoOffer,
} from "@/lib/services/reservations/waitlist";
import { listAlerts } from "@/lib/services/core/alerts";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, company: string, eva: string, supplierBig: string, supplierSmall: string, recipe: string;
const today = "2026-12-01";
const viewer = (): AccessContext => ({ ...A.ctx, role: "viewer" });
const cook = (): AccessContext => ({ ...A.ctx, role: "cuisine" });
let inv = 0;
async function invoice(
  supplierId: string,
  date: string,
  ht: string,
  opts: { kind?: "invoice" | "credit_note"; category?: string } = {},
) {
  const [r] = await db
    .insert(schema.purchaseInvoices)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      supplierId,
      invoiceNumber: `F-${++inv}`,
      kind: opts.kind ?? "invoice",
      invoiceDate: date,
      totalHt: ht,
      totalVat: "0",
      totalTtc: ht,
      createdBy: A.ctx.userId,
    })
    .returning({ id: schema.purchaseInvoices.id });
  await db.insert(schema.purchaseInvoiceLines).values({
    organizationId: A.ctx.organizationId,
    invoiceId: r!.id,
    position: 1,
    label: "Ligne",
    category: opts.category ?? "food",
    quantity: "1",
    unit: "u",
    unitPriceHt: ht,
    vatRate: "0.20",
    lineHt: ht,
  } as never);
  return r!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Soleil SAS" });
  company = co.id;
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Eva",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Max",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-02-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" },
  });
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Direction",
    firstName: "Jo",
    birthName: "Gérant",
    contract: { kind: "dirigeant", startDate: "2026-01-01", position: "Gérant" },
  });
  const [s1] = await db
    .insert(schema.suppliers)
    .values({ organizationId: A.ctx.organizationId, name: "Grossiste Exemple", createdBy: A.ctx.userId })
    .returning();
  const [s2] = await db
    .insert(schema.suppliers)
    .values({ organizationId: A.ctx.organizationId, name: "Petit Maraîcher", createdBy: A.ctx.userId })
    .returning();
  supplierBig = s1!.id;
  supplierSmall = s2!.id;
  const [r] = await db
    .insert(schema.recipes)
    .values({ organizationId: A.ctx.organizationId, name: "Entrecôte frites", course: "plat", createdBy: A.ctx.userId })
    .returning();
  recipe = r!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("registres de conformité", () => {
  it("exercice incendie : échéance proposée à 6 mois, participants obligatoires, date future refusée", async () => {
    await expect(
      addRegisterEntry(
        A.ctx,
        { establishmentId: est, kind: "exercice_incendie", topic: "evacuation", performedOn: "2026-06-10" },
        today,
      ),
    ).rejects.toThrow(/participants/);
    await expect(
      addRegisterEntry(
        A.ctx,
        {
          establishmentId: est,
          kind: "exercice_incendie",
          topic: "evacuation",
          performedOn: "2026-12-02",
          participants: "8",
        },
        today,
      ),
    ).rejects.toThrow(/futur/);
    const row = await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est,
        kind: "exercice_incendie",
        topic: "evacuation",
        performedOn: "2026-06-10",
        participants: "8",
        durationMinutes: "4",
        result: "conforme",
      },
      today,
    );
    expect(row.nextDueOn).toBe("2026-12-10");
    const { latest } = await listRegister(A.ctx, est, "exercice_incendie", today);
    expect(latest.find((l) => l.topic === "evacuation")).toMatchObject({ state: "soon", days: 9 });
  });
  it("EPI : salarié de l'établissement obligatoire, droits et isolation", async () => {
    await expect(
      addRegisterEntry(A.ctx, { establishmentId: est, kind: "epi", topic: "gants_coupure", performedOn: today }, today),
    ).rejects.toThrow(/salarié/);
    await expect(
      addRegisterEntry(
        viewer(),
        { establishmentId: est, kind: "epi", topic: "gants_coupure", performedOn: today, employeeId: eva },
        today,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addRegisterEntry(
        B.ctx,
        { establishmentId: est, kind: "epi", topic: "gants_coupure", performedOn: today, employeeId: eva },
        today,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addRegisterEntry(
        A.ctx,
        { establishmentId: est, kind: "epi", topic: "inconnu", performedOn: today, employeeId: eva },
        today,
      ),
    ).rejects.toThrow(/Type inconnu/);
    const r = await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est,
        kind: "epi",
        topic: "gants_coupure",
        performedOn: today,
        employeeId: eva,
        quantity: "2",
        size: "8",
      },
      today,
    );
    expect(r.nextDueOn).toBeNull();
    const list = await listRegister(viewer(), est, "epi", today);
    expect(list.entries[0]).toMatchObject({ employeeName: "Eva Exemple", quantity: 2, title: "Gants anti-coupure" });
    await expect(listRegister(B.ctx, est, "epi", today)).rejects.toThrow(PermissionDeniedError);
  });
  it("annulation avec motif, jamais supprimée, audit écrit", async () => {
    const r = await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "epi", topic: "tablier", performedOn: today, employeeId: eva },
      today,
    );
    await expect(cancelRegisterEntry(A.ctx, r.id, "")).rejects.toThrow(/motif/);
    await cancelRegisterEntry(A.ctx, r.id, "Erreur de saisie");
    await expect(cancelRegisterEntry(A.ctx, r.id, "Encore")).rejects.toThrow(/déjà annulée/);
    const list = await listRegister(A.ctx, est, "epi", today);
    expect(list.entries.at(-1)).toMatchObject({ id: r.id, cancelReason: "Erreur de saisie" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.id), eq(schema.auditLog.action, "register.cancel")));
    expect(audit).toHaveLength(1);
  });
  it("contrôles remplis tout seuls depuis les rapports rangés dans Documents, une seule fois", async () => {
    await addDocument(
      A.ctx,
      {
        establishmentId: est,
        category: "controle",
        title: "Rapport extincteurs 2026",
        party: "Sécurité Feu Exemple",
        issuedOn: "2026-03-01",
        expiresOn: "2027-03-01",
        checklistCode: "extincteurs",
      },
      null,
    );
    await addDocument(
      A.ctx,
      {
        establishmentId: est,
        category: "controle",
        title: "Vérification électrique",
        party: "Bureau Exemple",
        issuedOn: "2025-10-01",
        checklistCode: "electricite",
      },
      null,
    );
    await addDocument(
      A.ctx,
      { establishmentId: est, category: "controle", title: "Sans date", checklistCode: "gaz" },
      null,
    );
    const first = await listRegister(A.ctx, est, "controle", today);
    expect(first.entries).toHaveLength(2);
    expect(first.entries.find((e) => e.topic === "extincteurs")).toMatchObject({
      source: "document",
      organism: "Sécurité Feu Exemple",
      nextDueOn: "2027-03-01",
      performedOn: "2026-03-01",
    });
    expect(first.entries.find((e) => e.topic === "electricite")!.nextDueOn).toBe("2026-10-01");
    expect(first.latest.find((l) => l.topic === "electricite")!.state).toBe("expired");
    expect(first.latest.find((l) => l.topic === "gaz")!.state).toBe("never");
    expect((await listRegister(A.ctx, est, "controle", today)).entries).toHaveLength(2);
    // Lecture seule : aucune écriture déclenchée.
    expect((await listRegister(viewer(), est, "controle", today)).entries).toHaveLength(2);
  });
  it("vigilance : fournisseurs au-dessus de 5 000 € HT sur 12 mois repérés dans les achats, avoirs déduits", async () => {
    await invoice(supplierBig, "2026-03-10", "3000");
    await invoice(supplierBig, "2026-09-10", "2500");
    await invoice(supplierBig, "2025-06-10", "9000");
    await invoice(supplierSmall, "2026-05-10", "5200");
    await invoice(supplierSmall, "2026-06-10", "400", { kind: "credit_note" });
    let v = await vigilanceOverview(A.ctx, est, today);
    expect(v.rows.map((r) => [r.name, r.totalHt, r.state])).toEqual([["Grossiste Exemple", "5500.00", "manquante"]]);
    await expect(
      addRegisterEntry(
        A.ctx,
        { establishmentId: est, kind: "vigilance", topic: "urssaf", performedOn: "2026-11-20" },
        today,
      ),
    ).rejects.toThrow(/fournisseur/);
    await addRegisterEntry(
      A.ctx,
      { establishmentId: est, kind: "vigilance", topic: "urssaf", performedOn: "2026-11-20", supplierId: supplierBig },
      today,
    );
    v = await vigilanceOverview(A.ctx, est, today);
    expect(v.rows[0]).toMatchObject({ state: "a_jour", attestation: { nextDueOn: "2027-05-20" } });
  });
  it("synthèse et alertes des registres", async () => {
    const sum = (await registersSummary(A.ctx, [est], today)).get(est)!;
    expect(sum.fireDrill.state).toBe("soon");
    expect(sum.controlsLate).toEqual(["Vérification des installations électriques"]);
    expect(sum.vigilanceMissing).toEqual([]);
    const alerts = await listAlerts(A.ctx, [est], today);
    expect(alerts.filter((a) => a.kind === "registre").map((a) => a.title)).toEqual([
      "Brasserie : 1 contrôle réglementaire échu",
    ]);
  });
});

describe("factures client", () => {
  it("liste coupée aux plus récentes : une facture ancienne encore à encaisser reste dans la liste et le total", async () => {
    const row = (n: number, date: string, paymentStatus: "paid" | "unpaid") => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "customer_invoice",
      externalId: `cli-${n}`,
      date,
      amount: "100",
      remaining: paymentStatus === "paid" ? "0" : "100",
      paymentStatus,
    });
    await db
      .insert(schema.pennylaneRecords)
      .values([row(1, "2025-01-10", "unpaid"), row(2, "2025-01-11", "paid"), row(3, "2026-05-01", "paid")]);
    const rows = await listCustomerInvoices(A.ctx, [est], db, 1);
    expect(rows.map((r) => r.externalId)).toEqual(["cli-3", "cli-1"]);
    await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.kind, "customer_invoice"));
  });
});

describe("immobilisations et crédit-bail", () => {
  it("factures proposées : 500 € HT et plus, sans denrées, pas encore inscrites ; Pennylane par catégorie", async () => {
    const oven = await invoice(supplierBig, "2026-04-01", "6000", { category: "cleaning_maintenance" });
    await invoice(supplierBig, "2026-04-02", "450", { category: "other" });
    const till = {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "pl-1",
      number: "PL-1",
      label: "Caisse enregistreuse",
      thirdParty: "Caisse Exemple",
      date: "2026-05-01",
      amount: "1200",
      tax: "200" as string | null,
      categories: [{ id: "1", label: "Immobilisations corporelles", weight: "1", groupId: null }],
    };
    // C19-112 : TVA inconnue = HT inconnu, jamais le TTC ; ni avoir, ni facture archivée.
    await db
      .insert(schema.pennylaneRecords)
      .values([
        till,
        { ...till, externalId: "pl-2", date: "2026-04-30", tax: null },
        { ...till, externalId: "pl-3", amount: "-1200", tax: "-200" },
        { ...till, externalId: "pl-4", raw: { archived_at: "2026-05-02T10:00:00Z" } },
      ]);
    const sug = await assetSuggestions(A.ctx, est, today);
    expect(sug.purchases.map((p) => p.id)).toEqual([oven]);
    expect(sug.pennylane.map((p) => [p.totalHt, p.amount])).toEqual([
      ["1000.00", "1200.0000"],
      [null, "1200.0000"],
    ]);
    // FIN-008 : avant inscription, le four est une charge d'avril ; après, sa dotation est répartie sur sa durée d'usage.
    const april = { from: "2026-04-01", to: "2026-04-30" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    expect(cat(await getOperatingResult(A.ctx, [est], april), "cleaning_maintenance")).toBe("6000.00");
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Four mixte",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-04-01",
      amountHt: "6000",
      purchaseInvoiceId: oven,
      supplierId: supplierBig,
    });
    const after = await getOperatingResult(A.ctx, [est], april);
    expect(cat(after, "cleaning_maintenance")).toBeNull();
    const dot = Money.of(cat(after, "other")!);
    expect(dot.compare(Money.of("0")) > 0 && dot.compare(Money.of("1000")) < 0).toBe(true);
    expect(after.chargesHt.warnings.join(" ")).toMatch(/Dotations aux amortissements estimées : 1 bien/);
    await expect(
      createAsset(A.ctx, {
        establishmentId: est,
        label: "Four mixte bis",
        category: "materiel_cuisine",
        financing: "achat",
        acquiredOn: "2026-04-01",
        amountHt: "6000",
        purchaseInvoiceId: oven,
      }),
    ).rejects.toThrow(/déjà inscrite/);
    expect((await assetSuggestions(A.ctx, est, today)).purchases).toEqual([]);
  });
  it("valeurs indicatives, crédit-bail, sortie avec motif ; droits", async () => {
    await expect(
      createAsset(A.ctx, {
        establishmentId: est,
        label: "Lave-vaisselle",
        category: "materiel_cuisine",
        financing: "credit_bail",
        acquiredOn: "2026-01-01",
      }),
    ).rejects.toThrow(/loyer/);
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Lave-vaisselle",
      category: "materiel_cuisine",
      financing: "credit_bail",
      acquiredOn: "2026-01-01",
      leaseMonthlyHt: "150,00",
      leaseEndOn: "2028-12-31",
      leaseResidualHt: "60",
    });
    await expect(
      createAsset(viewer(), {
        establishmentId: est,
        label: "X",
        category: "autre",
        financing: "achat",
        acquiredOn: today,
        amountHt: "600",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    const reg = await listAssets(A.ctx, est, today);
    const ovenRow = reg.items.find((i) => i.label === "Four mixte")!;
    expect(ovenRow.usefulLifeMonths).toBe(60);
    expect(ovenRow.dotationThisYear).toBe("900.00");
    expect(ovenRow.netBookValue).toBe("5196.67");
    expect(reg.items.find((i) => i.label === "Lave-vaisselle")!.lease).toMatchObject({
      months: 25,
      remainingHt: "3810.00",
    });
    expect(reg.totals).toMatchObject({ grossHt: "6000.00", leaseMonthly: "150.00" });
    await expect(disposeAsset(A.ctx, ovenRow.id, { disposedOn: today, reason: "" })).rejects.toThrow(/motif/);
    await disposeAsset(A.ctx, ovenRow.id, { disposedOn: today, reason: "Vendu" });
    expect((await listAssets(A.ctx, est, today)).totals.grossHt).toBe("0.00");
    await expect(listAssets(B.ctx, est, today)).rejects.toThrow(PermissionDeniedError);
  });

  it("FIN-008 : bien lié à sa pièce Pennylane jumelle d'une facture ALTAIR : la facture ALTAIR n'est plus comptée en plus de la dotation", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Cuisiniste Exemple", createdBy: A.ctx.userId })
      .returning();
    const altair = await invoice(sup!.id, "2026-03-02", "12000", { category: "cleaning_maintenance" });
    const [num] = await db
      .select({ n: schema.purchaseInvoices.invoiceNumber })
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.id, altair));
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-four",
        number: num!.n,
        thirdParty: "Cuisiniste Exemple",
        date: "2026-03-02",
        raw: { currency_amount_before_tax: "12000" },
        categories: [{ id: "2", label: "Matériel et outillage", weight: "1", groupId: null }],
      })
      .returning();
    const march = { from: "2026-03-01", to: "2026-03-31" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    expect(cat(await getOperatingResult(A.ctx, [est], march), "cleaning_maintenance")).toBe("12000.00");
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Four à sole",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-03-02",
      amountHt: "12000",
      pennylaneRecordId: rec!.id,
    });
    const after = await getOperatingResult(A.ctx, [est], march);
    // Avant correctif : 12 000 € d'achat ALTAIR + la dotation. Après : la dotation seule (moins de 1 000 € sur mars).
    expect(cat(after, "cleaning_maintenance")).toBeNull();
    const dot = Money.of(cat(after, "other")!);
    expect(dot.compare(Money.of("0")) > 0 && dot.compare(Money.of("1000")) < 0).toBe(true);
  });

  it("FIN-008 : bien saisi sans pièce : amorti, aucune charge retirée par supposition (charge récurrente du même montant comprise), avertissement exact", async () => {
    const june = { from: "2026-06-01", to: "2026-06-30" },
      year = { from: "2026-01-01", to: "2026-12-31" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    // Loyer récurrent de 2 400 par mois, même montant que le bien : il reste entier, en juin comme sur l'année.
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "rent",
      label: "Loyer",
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      amountHt: "2400",
      vatRate: "20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    } as never);
    const rentYear = cat(await getOperatingResult(A.ctx, [est], year), "rent");
    const before = Money.of(cat(await getOperatingResult(A.ctx, [est], june), "other") ?? "0");
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Trancheuse",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-06-03",
      amountHt: "2400",
    });
    const after = await getOperatingResult(A.ctx, [est], june);
    // 2 400 € sur 5 ans : environ 40 € par mois (prorata aux jours, à partir du 3 juin).
    const added = Money.of(cat(after, "other")!).sub(before);
    expect(added.compare(Money.of("30")) > 0 && added.compare(Money.of("41")) < 0).toBe(true);
    expect(cat(after, "rent")).toBe("2400.00");
    expect(cat(await getOperatingResult(A.ctx, [est], year), "rent")).toBe(rentYear);
    expect(after.chargesHt.warnings.join(" ")).toMatch(
      /1 bien du registre des immobilisations sans pièce d'achat liée \(Trancheuse\), mais amorti\. Si la facture est aussi saisie en charge .* comptée deux fois\.(?! *Conformité)/,
    );
  });

  it("FIN-008 : lien choisi par l'utilisateur, enregistré une fois : la facture sort des charges du mois comme de l'année", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Hottes Exemple", createdBy: A.ctx.userId })
      .returning();
    const hotte = await invoice(sup!.id, "2026-08-03", "3600", { category: "cleaning_maintenance" });
    const other = await invoice(sup!.id, "2026-07-30", "3600", { category: "cleaning_maintenance" });
    const asset = await createAsset(A.ctx, {
      establishmentId: est,
      label: "Hotte aspirante",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-08-01",
      amountHt: "3600",
    });
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    const aug = { from: "2026-08-01", to: "2026-08-31" },
      jul = { from: "2026-07-01", to: "2026-07-31" },
      year = { from: "2026-01-01", to: "2026-12-31" };
    // Rien n'est deviné : deux factures de même montant restent comptées tant que l'utilisateur n'a pas choisi.
    expect(cat(await getOperatingResult(A.ctx, [est], aug), "cleaning_maintenance")).toBe("3600.00");
    const yearBefore = Money.of(cat(await getOperatingResult(A.ctx, [est], year), "cleaning_maintenance")!);
    const cands = await assetLinkCandidates(A.ctx, asset.id);
    expect(cands.map((c) => c.id)).toEqual(expect.arrayContaining([hotte, other]));
    await expect(linkAssetDocument(viewer(), asset.id, { purchaseInvoiceId: hotte })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(linkAssetDocument(B.ctx, asset.id, { purchaseInvoiceId: hotte })).rejects.toThrow(/introuvable/);
    await linkAssetDocument(A.ctx, asset.id, { purchaseInvoiceId: hotte });
    await expect(linkAssetDocument(A.ctx, asset.id, { purchaseInvoiceId: other })).rejects.toThrow(/déjà lié/);
    expect(cat(await getOperatingResult(A.ctx, [est], aug), "cleaning_maintenance")).toBeNull();
    expect(cat(await getOperatingResult(A.ctx, [est], jul), "cleaning_maintenance")).toBe("3600.00");
    expect(
      yearBefore.sub(Money.of(cat(await getOperatingResult(A.ctx, [est], year), "cleaning_maintenance")!)).toFixed(),
    ).toBe("3600.00");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "asset.link")));
    expect(audit).toHaveLength(1);
  });

  it("FIN-008 : facture présente dans ALTAIR et Pennylane (jumelle exacte), bien lié ensuite à la pièce Pennylane : comptée zéro fois en charge", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Lave Exemple", createdBy: A.ctx.userId })
      .returning();
    const altair = await invoice(sup!.id, "2026-10-05", "9000", { category: "cleaning_maintenance" });
    const [num] = await db
      .select({ n: schema.purchaseInvoices.invoiceNumber })
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.id, altair));
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-lave",
        number: num!.n,
        thirdParty: "Lave Exemple",
        date: "2026-10-05",
        raw: { currency_amount_before_tax: "9000" },
        categories: [{ id: "2", label: "Matériel et outillage", weight: "1", groupId: null }],
      })
      .returning();
    const oct = { from: "2026-10-01", to: "2026-10-31" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    expect(cat(await getOperatingResult(A.ctx, [est], oct), "cleaning_maintenance")).toBe("9000.00");
    const asset = await createAsset(A.ctx, {
      establishmentId: est,
      label: "Lave-batterie",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-10-05",
      amountHt: "9000",
    });
    expect(cat(await getOperatingResult(A.ctx, [est], oct), "cleaning_maintenance")).toBe("9000.00");
    await linkAssetDocument(A.ctx, asset.id, { pennylaneRecordId: rec!.id });
    const after = await getOperatingResult(A.ctx, [est], oct);
    expect(cat(after, "cleaning_maintenance")).toBeNull();
    expect(after.chargesHt.warnings.join(" ")).not.toMatch(/Lave-batterie\) : amorti/);
  });

  it("FIN-008 : pièce Pennylane d'un bien jumelle proche (à confirmer) d'une facture ALTAIR : rien n'est retiré avant décision, double compte signalé", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Froid Exemple", createdBy: A.ctx.userId })
      .returning();
    await invoice(sup!.id, "2026-09-02", "8000", { category: "cleaning_maintenance" });
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-froid",
        number: "AUTRE-REF",
        thirdParty: "Froid Exemple",
        date: "2026-09-06",
        raw: { currency_amount_before_tax: "8000" },
        categories: [{ id: "2", label: "Matériel et outillage", weight: "1", groupId: null }],
      })
      .returning();
    const sept = { from: "2026-09-01", to: "2026-09-30" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Chambre froide",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-09-06",
      amountHt: "8000",
      pennylaneRecordId: rec!.id,
    });
    const after = await getOperatingResult(A.ctx, [est], sept);
    expect(cat(after, "cleaning_maintenance")).toBe("8000.00");
    expect(after.chargesHt.warnings.join(" ")).toMatch(
      /Pièce Pennylane AUTRE-REF d'un bien du registre : une facture ALTAIR proche .* confirmez « même pièce »/,
    );
  });
  it("FIN-008 : pièce Pennylane d'un bien qui récapitule acompte et solde ALTAIR : signalée avant décision, les deux factures sortent après « même pièce »", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Fours Exemple", createdBy: A.ctx.userId })
      .returning();
    const acompte = await invoice(sup!.id, "2026-11-03", "3600", { category: "cleaning_maintenance" });
    const solde = await invoice(sup!.id, "2026-11-20", "8400", { category: "cleaning_maintenance" });
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-fours",
        number: "FOUR-12",
        thirdParty: "Fours Exemple",
        date: "2026-11-28",
        raw: { currency_amount_before_tax: "12000" },
        categories: [{ id: "2", label: "Matériel et outillage", weight: "1", groupId: null }],
      })
      .returning();
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Four à bois",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-11-20",
      amountHt: "12000",
      pennylaneRecordId: rec!.id,
    });
    const before = await getOperatingResult(A.ctx, [est], nov);
    expect(cat(before, "cleaning_maintenance")).toBe("12000.00");
    expect(before.chargesHt.warnings.join(" ")).toMatch(
      /Pièce Pennylane Relevé FOUR-12 d'un bien du registre : 2 factures ALTAIR qu'elle semble récapituler .* encore comptées en charge/,
    );
    await decidePennylaneMatch(A.ctx, {
      recordId: rec!.id,
      purchaseInvoiceId: acompte,
      decision: "same",
      coveredInvoiceIds: [acompte, solde],
    });
    const after = await getOperatingResult(A.ctx, [est], nov);
    expect(cat(after, "cleaning_maintenance")).toBeNull();
    expect(after.chargesHt.warnings.join(" ")).not.toMatch(/FOUR-12 d'un bien/);
  });

  it("FIN-008 : un lien erroné se retire (droits, audit) et la pièce redevient une charge ; un avoir ne se lie pas", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Erreur Exemple", createdBy: A.ctx.userId })
      .returning();
    const wrong = await invoice(sup!.id, "2026-12-01", "1500", { category: "cleaning_maintenance" });
    const asset = await createAsset(A.ctx, {
      establishmentId: est,
      label: "Batteur",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-12-01",
      amountHt: "1500",
    });
    const dec = { from: "2026-12-01", to: "2026-12-31" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    await linkAssetDocument(A.ctx, asset.id, { purchaseInvoiceId: wrong });
    expect(cat(await getOperatingResult(A.ctx, [est], dec), "cleaning_maintenance")).toBeNull();
    await expect(unlinkAssetDocument(viewer(), asset.id)).rejects.toThrow(PermissionDeniedError);
    await expect(unlinkAssetDocument(B.ctx, asset.id)).rejects.toThrow(/introuvable/);
    await unlinkAssetDocument(A.ctx, asset.id);
    await expect(unlinkAssetDocument(A.ctx, asset.id)).rejects.toThrow(/aucune pièce/);
    expect(cat(await getOperatingResult(A.ctx, [est], dec), "cleaning_maintenance")).toBe("1500.00");
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(
          and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "asset.unlink")),
        ),
    ).toHaveLength(1);
    const avoir = await invoice(sup!.id, "2026-12-02", "1500", {
      kind: "credit_note",
      category: "cleaning_maintenance",
    });
    await expect(linkAssetDocument(A.ctx, asset.id, { purchaseInvoiceId: avoir })).rejects.toThrow(
      /avoir ou facture annulée exclus/,
    );
  });
  it("FIN-008 : relevé mixte (bien et marchandises) lié à un bien : rien n'est retiré, avertissement nommé, en mois comme en année", async () => {
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.ctx.organizationId, name: "Grossiste Mixte", createdBy: A.ctx.userId })
      .returning();
    const four = await invoice(sup!.id, "2027-02-03", "12000", { category: "cleaning_maintenance" });
    const m1 = await invoice(sup!.id, "2027-02-10", "1000", { category: "food" });
    const m2 = await invoice(sup!.id, "2027-02-20", "2000", { category: "food" });
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-gros",
        number: "REL-02",
        thirdParty: "Grossiste Mixte",
        date: "2027-02-28",
        raw: { currency_amount_before_tax: "15000" },
        categories: [{ id: "3", label: "Achats de marchandises", weight: "1", groupId: null }],
      })
      .returning();
    await decidePennylaneMatch(A.ctx, {
      recordId: rec!.id,
      purchaseInvoiceId: four,
      decision: "same",
      coveredInvoiceIds: [four, m1, m2],
    });
    const feb = { from: "2027-02-01", to: "2027-02-28" },
      year = { from: "2027-01-01", to: "2027-12-31" };
    const cat = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
      r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;
    const cogsBefore = (await getOperatingResult(A.ctx, [est], feb)).costOfGoods.value;
    const yearCogsBefore = (await getOperatingResult(A.ctx, [est], year)).costOfGoods.value;
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Four mixte grossiste",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2027-02-03",
      amountHt: "12000",
      pennylaneRecordId: rec!.id,
    });
    for (const [p, cogs] of [
      [feb, cogsBefore],
      [year, yearCogsBefore],
    ] as const) {
      const r = await getOperatingResult(A.ctx, [est], p);
      expect(r.costOfGoods.value).toBe(cogs);
      expect(cat(r, "cleaning_maintenance")).toBe("12000.00");
      expect(r.chargesHt.warnings.join(" ")).toMatch(
        /La pièce Pennylane Relevé REL-02 liée au bien Four mixte grossiste récapitule 3 factures ALTAIR pour 15000,00 € HT, différent du coût du bien : rien n'est retiré/,
      );
    }
  });

  it("FIN-008 : retrait d'un lien Pennylane ; lien et retrait refusés dans un mois clôturé", async () => {
    const [rec] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "pl-vitrine",
        number: "VIT-1",
        thirdParty: "Vitrines Exemple",
        date: "2025-03-05",
        raw: { currency_amount_before_tax: "2000" },
        categories: [{ id: "2", label: "Matériel et outillage", weight: "1", groupId: null }],
      })
      .returning();
    const asset = await createAsset(A.ctx, {
      establishmentId: est,
      label: "Vitrine",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2025-03-05",
      amountHt: "2000",
      pennylaneRecordId: rec!.id,
    });
    await unlinkAssetDocument(A.ctx, asset.id);
    expect(
      (await db.select().from(schema.fixedAssets).where(eq(schema.fixedAssets.id, asset.id)))[0]!.pennylaneRecordId,
    ).toBeNull();
    await closePeriod(A.ctx, { establishmentId: est, month: "2025-03", today });
    await expect(linkAssetDocument(A.ctx, asset.id, { pennylaneRecordId: rec!.id })).rejects.toThrow(/clôtur/);
    const linked = await createAsset(A.ctx, {
      establishmentId: est,
      label: "Vitrine bis",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2025-04-02",
      amountHt: "900",
    }).catch((e: Error) => e);
    expect(linked).not.toBeInstanceOf(Error);
    await db.update(schema.fixedAssets).set({ pennylaneRecordId: rec!.id }).where(eq(schema.fixedAssets.id, asset.id));
    await expect(unlinkAssetDocument(A.ctx, asset.id)).rejects.toThrow(/clôtur/);
  });
});

describe("calendrier fiscal et social", () => {
  it("réglages manquants signalés, puis échéances calculées depuis la trésorerie et l'effectif de l'équipe", async () => {
    let cal = await adminCalendar(A.ctx, today);
    expect(cal.missing.map((m) => m.what)).toEqual([
      "Brasserie : régime et jour d'échéance de la TVA",
      "Soleil SAS : mois de clôture de l'exercice",
      "Soleil SAS : soumise ou non à l'impôt sur les sociétés",
    ]);
    expect(cal.companies[0]).toMatchObject({ headcount: 2, employed: 2 });
    // Un apprenti est salarié et déclaré, mais ne compte pas dans les seuils (L1111-3, C02-254).
    const { id: apprenti } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lou",
      birthName: "Apprenante",
      contract: {
        kind: "apprentissage",
        startDate: "2026-09-01",
        endDate: "2027-08-31",
        position: "Apprentie cuisine",
        weeklyHours: "35",
        hourlyRateGross: "12.02",
      },
    });
    expect((await adminCalendar(A.ctx, today)).companies[0]).toMatchObject({ headcount: 2, employed: 3 });
    await db.delete(schema.employees).where(eq(schema.employees.id, apprenti));
    expect(cal.deadlines.filter((d) => d.kind === "social")[0]).toMatchObject({ date: "2026-12-15" });
    await saveCashSettings(A.ctx, est, { vatRegime: "monthly", vatDueDay: "19" } as never);
    await expect(
      saveCalendarSettings(viewer(), { companyId: company, fiscalYearEndMonth: "12", corporateTax: "oui", dsnDay: "" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveCalendarSettings(B.ctx, { companyId: company, fiscalYearEndMonth: "12", corporateTax: "oui", dsnDay: "" }),
    ).rejects.toThrow(/introuvable/);
    await saveCalendarSettings(A.ctx, {
      companyId: company,
      fiscalYearEndMonth: "12",
      corporateTax: "oui",
      dsnDay: "",
    });
    cal = await adminCalendar(A.ctx, today);
    expect(cal.missing).toEqual([]);
    expect(
      cal.deadlines
        .slice(0, 3)
        .map((d) => `${d.date} ${d.kind}`)
        .sort(),
    ).toEqual(["2026-12-15 cfe", "2026-12-15 impot_societes", "2026-12-15 social"]);
    expect(cal.deadlines.some((d) => d.kind === "tva" && d.date === "2026-12-19")).toBe(true);
    expect(cal.companies[0]!.thresholds.find((t) => t.code === "cse")!.state).toBe("non_atteint");
    const alerts = await listAlerts(A.ctx, [est], "2026-12-10");
    expect(alerts.filter((a) => a.kind === "echeance").map((a) => a.date)).toEqual([
      "2026-12-15",
      "2026-12-15",
      "2026-12-15",
    ]);
  });
});

describe("exercice et impôt de la société (audit 360° C07-053)", () => {
  it("deux personnes : chacune garde ce qu'elle a changé, un champ non touché ne revient pas en arrière", async () => {
    const lire = async () =>
      (
        await db
          .select({ s: schema.companies.calendarSettings })
          .from(schema.companies)
          .where(eq(schema.companies.id, company))
      )[0]!.s;
    const vide = { companyId: company, fiscalYearEndMonth: "", corporateTax: "", dsnDay: "" } as const;
    await saveCalendarSettings(A.ctx, vide);
    await Promise.all([
      saveCalendarSettings(A.ctx, { ...vide, fiscalYearEndMonth: "6" }, db, new Set(["corporateTax", "dsnDay"])),
      saveCalendarSettings(A.ctx, { ...vide, corporateTax: "non" }, db, new Set(["fiscalYearEndMonth", "dsnDay"])),
    ]);
    expect(await lire()).toEqual({ fiscalYearEndMonth: 6, corporateTax: false, dsnDay: null });
    // Vider un champ reste possible quand la personne l'a touché.
    await saveCalendarSettings(A.ctx, vide, db, new Set(["corporateTax", "dsnDay"]));
    expect(await lire()).toEqual({ fiscalYearEndMonth: null, corporateTax: false, dsnDay: null });
  });
});

describe("contrôle qualité par plat", () => {
  it("cible par plat (recipes.manage), contrôle au passe par un cuisinier, verdict et statistiques", async () => {
    await expect(setDishTarget(cook(), { recipeId: recipe, portionWeightG: "320" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await setDishTarget(A.ctx, {
      recipeId: recipe,
      portionWeightG: "320",
      tolerancePct: "",
      platingStandard: "Frites à droite",
    });
    // Page ouverte avant cette saisie (C07-250) : le poids changé s'écrit, le dressage d'un collègue reste.
    await setDishTarget(
      A.ctx,
      { recipeId: recipe, portionWeightG: "320", tolerancePct: "", platingStandard: "" },
      undefined,
      new Set(["tolerancePct", "platingStandard"]),
    );
    expect((await dishTargets(A.ctx)).find((x) => x.id === recipe)).toMatchObject({
      portionWeightG: 320,
      platingStandard: "Frites à droite",
    });
    const ok = await recordDishCheck(
      cook(),
      { establishmentId: est, recipeId: recipe, weightG: "330", platingOk: "oui", temperatureOk: "" },
      null,
      new Date("2026-12-01T12:10:00Z"),
    );
    expect(ok).toMatchObject({ conform: true, verdict: "conforme", deltaG: 10 });
    const ko = await recordDishCheck(
      cook(),
      { establishmentId: est, recipeId: recipe, weightG: "280", platingOk: "oui", temperatureOk: "oui" },
      null,
      new Date("2026-12-01T12:20:00Z"),
    );
    expect(ko).toMatchObject({ conform: false, verdict: "trop_leger" });
    // C01-210 : « 320.5 » répondait « Un choix n'est plus possible : rechargez la page ».
    await expect(
      recordDishCheck(cook(), { establishmentId: est, recipeId: recipe, platingOk: "oui", weightG: "320.5" }),
    ).rejects.toThrow(/Poids entre 1 et 20 000 g, sans virgule/);
    await expect(recordDishCheck(cook(), { establishmentId: est, recipeId: recipe, platingOk: "non" })).rejects.toThrow(
      /dressage/i,
    );
    // C01-357 : une assiette trop froide se note avec ce qui a été fait.
    await expect(
      recordDishCheck(cook(), { establishmentId: est, recipeId: recipe, platingOk: "oui", temperatureOk: "non" }),
    ).rejects.toThrow(/Température non conforme : indiquez/);
    await expect(recordDishCheck(B.ctx, { establishmentId: estB, recipeId: recipe, platingOk: "oui" })).rejects.toThrow(
      /Plat introuvable/,
    );
    const checks = await listDishChecks(A.ctx, est, "2026-11-01", today);
    expect(checks).toHaveLength(2);
    expect(dishStats(checks)[0]).toMatchObject({ count: 2, conform: 1, light: 1, temperatureKo: 0, avgDeltaG: -15 });
  });

  it("C01-360 : un contrôle mal saisi s'annule avec un motif, reste visible et ne compte plus", async () => {
    const [ko] = (await listDishChecks(A.ctx, est, "2026-11-01", today)).filter((c) => !c.conform);
    await expect(cancelDishCheck(cook(), ko!.id, "erreur de pesée")).rejects.toThrow(PermissionDeniedError);
    await expect(cancelDishCheck(A.ctx, ko!.id, " x ")).rejects.toThrow(/motif/);
    await expect(cancelDishCheck(B.ctx, ko!.id, "erreur de pesée")).rejects.toThrow(/introuvable/);
    // La base refuse toute autre retouche du registre.
    const q = schema.dishQualityChecks;
    await expect(db.update(q).set({ weightG: 320 }).where(eq(q.id, ko!.id))).rejects.toThrow();
    await expect(db.delete(q).where(eq(q.id, ko!.id))).rejects.toThrow();

    await cancelDishCheck(A.ctx, ko!.id, "erreur de pesée");
    await expect(cancelDishCheck(A.ctx, ko!.id, "encore")).rejects.toThrow(/déjà annulé/);
    const after = await listDishChecks(A.ctx, est, "2026-11-01", today);
    expect(after).toHaveLength(2);
    expect(after.find((c) => c.id === ko!.id)).toMatchObject({ cancelReason: "erreur de pesée" });
    expect(dishStats(after)[0]).toMatchObject({ count: 1, conform: 1, light: 0, avgDeltaG: 10 });
  });
});

describe("liste d'attente des réservations", () => {
  it("une annulation propose la place par e-mail au premier inscrit qui convient, puis réservation en un clic", async () => {
    await createDefaultServices(A.ctx, est);
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "bistrot@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
    });
    const day = "2027-03-12";
    const res = await createReservation(A.ctx, {
      establishmentId: est,
      day,
      time: "20:00",
      covers: 4,
      name: "Partant",
      phone: "0600000001",
    });
    await expect(
      addToWaitlist(
        A.ctx,
        { establishmentId: est, day, timeFrom: "19:00", timeTo: "21:00", covers: 2, name: "Sans contact" },
        today,
      ),
    ).rejects.toThrow(/téléphone ou un e-mail/);
    await expect(
      addToWaitlist(
        A.ctx,
        {
          establishmentId: est,
          day: "2026-11-30",
          timeFrom: "19:00",
          timeTo: "21:00",
          covers: 2,
          name: "Passé",
          phone: "0600000009",
        },
        today,
      ),
    ).rejects.toThrow(/passé/);
    const phoneOnly = await addToWaitlist(
      A.ctx,
      {
        establishmentId: est,
        day,
        timeFrom: "19:00",
        timeTo: "21:00",
        covers: 2,
        name: "Téléphone seul",
        phone: "0600000002",
      },
      today,
    );
    const first = await addToWaitlist(
      A.ctx,
      {
        establishmentId: est,
        day,
        timeFrom: "19:30",
        timeTo: "21:00",
        covers: 3,
        name: "Alice Exemple",
        email: "alice@example.com",
      },
      today,
    );
    await addToWaitlist(
      A.ctx,
      {
        establishmentId: est,
        day,
        timeFrom: "19:00",
        timeTo: "22:00",
        covers: 2,
        name: "Bruno Exemple",
        email: "bruno@example.com",
      },
      today,
    );
    const r = await setReservationStatus(A.ctx, res.reservation.id, "annulee", { reason: "Client malade" });
    expect(r.waitlistOffered).toBe("Alice Exemple");
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.kind, "reservation_liste_attente"));
    expect(mails.map((m) => m.toEmail)).toEqual(["alice@example.com"]);
    expect(mails[0]!.subject).toContain("20 h 00");
    const list = await listWaitlist(viewer(), est, today);
    expect(list.find((w) => w.id === first.id)).toMatchObject({ status: "proposee", offeredTime: "20:00" });
    expect(list.find((w) => w.id === phoneOnly.id)!.freeSlots).toContain("20:00");
    const conv = await convertWaitlist(A.ctx, first.id, { time: "20:00" });
    expect(conv.reservation).toMatchObject({ day, time: "20:00", covers: 3, name: "Alice Exemple" });
    await expect(convertWaitlist(A.ctx, first.id, { time: "20:00" })).rejects.toThrow(/plus en attente/);
    await removeFromWaitlist(A.ctx, phoneOnly.id, "A trouvé ailleurs");
    expect((await listWaitlist(A.ctx, est, today)).find((w) => w.id === phoneOnly.id)).toMatchObject({
      status: "annulee",
      closeReason: "A trouvé ailleurs",
    });
  });
  it("proposition automatique coupée : l'annulation ne prévient personne ; droits", async () => {
    await expect(setWaitlistAutoOffer(viewer(), est, false)).rejects.toThrow(PermissionDeniedError);
    await setWaitlistAutoOffer(A.ctx, est, false);
    const res = await createReservation(A.ctx, {
      establishmentId: est,
      day: "2027-03-12",
      time: "19:00",
      covers: 2,
      name: "Autre",
      phone: "0600000003",
    });
    const r = await setReservationStatus(A.ctx, res.reservation.id, "annulee", { reason: "Annulé" });
    expect(r.waitlistOffered).toBeNull();
    await expect(
      addToWaitlist(
        viewer(),
        {
          establishmentId: est,
          day: "2027-03-12",
          timeFrom: "19:00",
          timeTo: "21:00",
          covers: 2,
          name: "X",
          phone: "0600000004",
        },
        today,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(listWaitlist(B.ctx, est, today)).rejects.toThrow(PermissionDeniedError);
  });
});
