import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { getPreBilan } from "@/lib/services/finance/pre-bilan";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import { D, toDecimal } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const TODAY = "2026-12-01";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PreBilan");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Pré-bilan SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Autre SAS" })).id,
      name: "Ailleurs",
    })
  ).id;
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "v.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2025-03-10;T0;Cuisine;2200,00;10;40",
      "2026-03-10;T1;Cuisine;3300,00;10;60",
      "2026-11-10;T2;Cuisine;1100,00;10;20",
    ].join("\n"),
    today: TODAY,
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "food",
    label: "Marchandises",
    periodStart: "2026-03-01",
    periodEnd: "2026-03-31",
    amountHt: "900",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer",
    periodStart: "2026-03-01",
    periodEnd: "2026-03-31",
    amountHt: "1000",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "insurance",
    label: "Assurance",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "300",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "taxes",
    label: "CFE",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "120",
    vatRate: "0",
    dataStatus: "real_unvalidated",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("pré-bilan de l'exercice (FIN-PREBILAN-001)", () => {
  it("compte de résultat à date, rubriques cohérentes au centime, année précédente", async () => {
    const p = await getPreBilan(A.ctx, [est], 2026, TODAY);
    expect(p.period).toEqual({ from: "2026-01-01", to: "2026-12-01" });
    expect(p.prevPeriod).toEqual({ from: "2025-01-01", to: "2025-12-01" });
    const l = Object.fromEntries(p.lines.map((x) => [x.key, x]));
    expect(l.revenue).toMatchObject({ current: "4000.00", previous: "2000.00" });
    expect(l.external!.current).toBe("1300.00");
    expect(l.external!.detail!.map((d) => d.label)).toEqual(["Loyer et charges locatives", "Assurances"]);
    expect(l.taxes!.current).toBe("120.00");
    // CA − achats consommés − charges externes − impôts et taxes − personnel = résultat d'exploitation
    const n = (v: string | null) => (v === null ? new D(0) : toDecimal(v));
    const computed = n(l.revenue!.current)
      .minus(n(l.cogs!.current))
      .minus(n(l.external!.current))
      .minus(n(l.taxes!.current))
      .minus(n(l.payroll!.current));
    expect(computed.toFixed(2)).toBe(toDecimal(l.operating!.current!).toFixed(2));
    expect(toDecimal(l.net!.current!).plus(toDecimal(l.tax!.current!)).toFixed(2)).toBe(
      toDecimal(l.operating!.current!).toFixed(2),
    );
    expect(p.months.rows).toHaveLength(12);
    expect(p.finished).toBe(false);
    expect(p.checks.find((c) => c.text.startsWith("Mois sans vente"))!.ok).toBe(false);
    expect(p.checks.find((c) => c.text.includes("Inventaire"))!.ok).toBeNull();
    // FIN-018 : méthode de valorisation du stock final signalée (dernier prix : à revoir ; CUMP : à confirmer).
    expect(p.checks.find((c) => c.text.startsWith("Stock valorisé"))).toMatchObject({ ok: false });
    await setValuationMethod(A.ctx, "cump");
    const q = await getPreBilan(A.ctx, [est], 2026, TODAY);
    expect(q.checks.find((c) => c.text.startsWith("Stock valorisé"))).toMatchObject({
      ok: true,
      text: expect.stringContaining("coût moyen pondéré"),
    });
    await setValuationMethod(A.ctx, "dernier_prix");
  });

  it("année future et autre organisation refusées", async () => {
    await expect(getPreBilan(A.ctx, [est], 2027, TODAY)).rejects.toThrow(/Année invalide/);
    await expect(getPreBilan(A.ctx, [estB], 2026, TODAY)).rejects.toThrow();
  });
});
