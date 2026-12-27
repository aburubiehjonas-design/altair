/**
 * Chiffre d'affaires du comptable (v0.572.1, audit Finance du 18/12) : dans une vue de plusieurs établissements, celui qui
 * n'a aucune vente de caisse prend le CA des comptes 70 lu dans Pennylane, et s'ajoute à la caisse des autres.
 * Données fictives uniquement.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { Money } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { getOperatingResult, revenueReader } from "@/lib/services/steering/reporting";
import { getProfitBreakdown } from "@/lib/services/finance/profit";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let withTill: string, withoutTill: string;
const NOV = { from: "2026-11-01", to: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Comptes70");
  const co = await createCompany(A.ctx, { legalName: "Comptes Exemple SAS" });
  withTill = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avec caisse" })).id;
  const co2 = await createCompany(A.ctx, { legalName: "Seconde Exemple SAS" });
  withoutTill = (await createEstablishment(A.ctx, { companyId: co2.id, name: "Sans caisse" })).id;
  const csv = [
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
    "2026-11-05;T1;Cuisine;1100,00;10;;20;CB",
  ].join("\n");
  expect(
    (
      await importSalesFile(A.ctx, {
        establishmentId: withTill,
        fileName: "nov.csv",
        content: csv,
        today: "2026-12-18",
      })
    ).ok,
  ).toBe(true);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    establishmentId: withoutTill,
    provider: "pennylane",
    status: "connected",
    secretEnc: "jeton-fictif-chiffre",
    publicConfig: { companyId: "pl-fictif", booksRevenue: { "2026-11": "30000.00", "2026-10": null } },
  });
});
afterAll(() => pool.end());

describe("CA du comptable sans caisse", () => {
  it("seul : le CA des comptes 70 remplit le chiffre d'affaires", async () => {
    const r = await getOperatingResult(A.ctx, [withoutTill], NOV);
    expect(Money.of(r.revenueHt.value!).equals(Money.of("30000"))).toBe(true);
    expect(r.revenueHt.sources[0]).toContain("comptes 70");
  });
  it("vue « Tous » : il s'ajoute à la caisse de l'autre établissement", async () => {
    const r = await getOperatingResult(A.ctx, [withTill, withoutTill], NOV);
    expect(Money.of(r.revenueHt.value!).equals(Money.of("31000"))).toBe(true);
    expect(r.revenueTtc.value).toBeNull();
  });
  it("un établissement avec caisse garde sa caisse seule", async () => {
    const r = await getOperatingResult(A.ctx, [withTill], NOV);
    expect(Money.of(r.revenueHt.value!).equals(Money.of("1000"))).toBe(true);
  });
  it("lecture du chiffre d'affaires seul : même valeur, même source, mêmes avertissements (C10-083)", async () => {
    const year = { from: "2026-01-01", to: "2026-12-17" },
      october = { from: "2026-10-01", to: "2026-10-31" };
    for (const ids of [[withTill], [withoutTill], [withTill, withoutTill]]) {
      const revenueOf = await revenueReader(A.ctx, ids, year);
      for (const p of [year, NOV, october]) {
        const full = (await getOperatingResult(A.ctx, ids, p)).revenueHt;
        expect({ ...revenueOf(p), computedAt: "" }).toEqual({ ...full, computedAt: "" });
      }
    }
  });
});

describe("société à deux restaurants, un seul Pennylane (C19-081)", () => {
  it("restaurant seul : non repris et expliqué ; société entière : son CA exact, caisse comprise", async () => {
    const co = await createCompany(A.ctx, { legalName: "Duo Exemple SAS" });
    const linked = (await createEstablishment(A.ctx, { companyId: co.id, name: "Duo relié" })).id;
    const other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Duo caisse" })).id;
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      establishmentId: linked,
      provider: "pennylane",
      status: "connected",
      secretEnc: "jeton-fictif-chiffre",
      publicConfig: { companyId: "pl-duo", booksRevenue: { "2026-11": "30000.00" } },
    });
    // Second restaurant sans activité : le montant est bien celui du restaurant relié.
    expect(Money.of((await getOperatingResult(A.ctx, [linked], NOV)).revenueHt.value!).toFixed()).toBe("30000.00");
    const content =
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement\n2026-11-06;D1;Cuisine;2200,00;10;;20;CB";
    const imported = await importSalesFile(A.ctx, {
      establishmentId: other,
      fileName: "duo.csv",
      content,
      today: "2026-12-18",
    });
    expect(imported.ok).toBe(true);
    const alone = await getOperatingResult(A.ctx, [linked], NOV);
    expect(alone.revenueHt.value).toBeNull();
    expect(alone.operatingResult.warnings.join(" ")).toContain("plusieurs restaurants de la même société");
    const whole = await getOperatingResult(A.ctx, [linked, other], NOV);
    expect(Money.of(whole.revenueHt.value!).toFixed()).toBe("30000.00");
  });
});

describe("impôt estimé sans caisse (C19-084)", () => {
  it("le taux vient des mois entiers du comptable, exercice dit partiel", async () => {
    await createExpense(A.ctx, {
      establishmentId: withoutTill,
      category: "rent",
      label: "Loyer fictif",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "1000",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    const v = await getProfitBreakdown(A.ctx, [withoutTill], NOV, { granularity: "month", compare: "none" });
    const t = v.taxes[0]!.current;
    expect(t.ratePct).not.toBeNull();
    expect(t.covered).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(t.partial).toBe(true);
    expect(v.total.line.tax.value).not.toBeNull();
  });
});

describe("CA du comptable par mois entier (audit Finance FI-06, v0.599)", () => {
  it("vue d'un jour : pas de CA du comptable, avertissement", async () => {
    const r = await getOperatingResult(A.ctx, [withoutTill], { from: "2026-11-10", to: "2026-11-10" });
    expect(r.revenueHt.value).toBeNull();
    expect(r.operatingResult.warnings.join(" ")).toContain("mois entier seulement");
  });
  it("le résultat dit d'où vient le CA", async () => {
    expect((await getOperatingResult(A.ctx, [withoutTill], NOV)).revenueFromBooks).toBe("all");
    expect((await getOperatingResult(A.ctx, [withTill, withoutTill], NOV)).revenueFromBooks).toBe("some");
    expect((await getOperatingResult(A.ctx, [withTill], NOV)).revenueFromBooks).toBeNull();
  });
});
