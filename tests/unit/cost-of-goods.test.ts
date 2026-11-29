import { describe, expect, it } from "vitest";
import {
  Money, computeOperatingResult, costOfGoodsInputs, inventoryChain,
  type CogsPurchaseInput, type ExpenseInput, type InventorySnapshot, type SaleInput,
} from "@/lib/finance";

const nov = { from: "2026-11-01", to: "2026-11-30" };
const now = "2026-11-29T12:00:00.000Z";
const inv = (id: string, countDate: string, byCategory: Record<string, string>, establishmentId = "E1"): InventorySnapshot => ({ id, establishmentId, countDate, byCategory });
const buy = (invoiceId: string, date: string, amountHt: string, category: CogsPurchaseInput["category"] = "food", establishmentId = "E1"): CogsPurchaseInput =>
  ({ invoiceId, establishmentId, category, date, amountHt, supplier: "Grossiste", status: "real_unvalidated" });
const sale = (date: string, ht: string): SaleInput => ({ id: `s-${date}`, businessDate: date, amountHt: ht, amountTtc: ht, covers: null, status: "real_unvalidated", batchId: "b1" });
const run = (inventories: InventorySnapshot[], purchases: CogsPurchaseInput[], establishmentIds = ["E1"], period = nov) => costOfGoodsInputs({ period, establishmentIds, inventories, purchases });
const result = (c: ReturnType<typeof run>, extra: ExpenseInput[] = [], period = nov) =>
  computeOperatingResult({ period, now, isDemo: false, lastSyncAt: null, sales: [sale(period.from, "10000.00")], expenses: [...extra, ...c.expenses], cogs: c.detail, valuationLabel: "Dernier prix d'achat" });

describe("Chaîne d'inventaires (FIN-RESULT-001)", () => {
  it("I0 au plus tard la veille du début, In le dernier jour ou après, intermédiaires inclus", () => {
    const c = inventoryChain([inv("c", "2026-11-30", {}), inv("a", "2026-10-31", {}), inv("old", "2026-09-30", {}), inv("b", "2026-11-15", {}), inv("after", "2026-12-31", {})], nov);
    expect(c.chain?.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
  it("donne le motif quand la chaîne est incomplète", () => {
    expect(inventoryChain([inv("a", "2026-11-01", {}), inv("c", "2026-11-30", {})], nov)).toEqual({ chain: null, reason: "aucun inventaire validé avant le 01/11/2026" });
    expect(inventoryChain([inv("a", "2026-10-31", {}), inv("c", "2026-11-29", {})], nov)).toEqual({ chain: null, reason: "aucun inventaire validé le 30/11/2026 ou après" });
    expect(inventoryChain([], nov).chain).toBeNull();
  });
});

describe("Coût des marchandises par variation de stock", () => {
  it("31/10 → 30/11 : consommation = initial + achats − final, les achats datés ne sont pas comptés une seconde fois", () => {
    const c = run([inv("I0", "2026-10-31", { food: "1000.00", beverage: "500.00" }), inv("I1", "2026-11-30", { food: "800.00", beverage: "600.00" })],
      [buy("F1", "2026-11-10", "2000.00"), buy("F2", "2026-11-20", "300.00", "beverage"), buy("F0", "2026-10-31", "999.00"), buy("X", "2026-11-12", "50.00", "cleaning_maintenance")]);
    expect(c.detail[0]).toMatchObject({ method: "stock_variation", reliability: "high", fallbackCategories: [] });
    expect(c.detail[0]!.segments.map((s) => [s.category, s.opening, s.purchases, s.closing, s.consumption, s.from, s.to])).toEqual([
      ["food", "1000.0000", "2000.0000", "800.0000", "2200.0000", "2026-11-01", "2026-11-30"],
      ["beverage", "500.0000", "300.0000", "600.0000", "200.0000", "2026-11-01", "2026-11-30"],
    ]);
    // Aucune facture food/beverage ne reste en charge datée ; l'achat hors marchandises reste à sa date.
    expect(c.expenses.filter((e) => e.source === "purchase").map((e) => e.id)).toEqual(["X"]);
    const r = result(c);
    expect(r.costOfGoods.value).toBe("2400.00");
    expect(r.chargesHt.value).toBe("2450.00");
    expect(r.grossMargin.value).toBe("7600.00");
    expect(r.grossMarginRate.value).toBe("76.00");
    expect(r.cogsMethod.method).toBe("stock_variation");
    expect(r.foodCostRatio.formula).toMatch(/consommation \(stock initial \+ achats − stock final\)/);
    expect(r.foodCostRatio.evidence).toEqual(expect.arrayContaining(["inventaire:I0", "inventaire:I1"]));
    expect(r.chargesHt.sources.join(" ")).toMatch(/Inventaires validés.*Dernier prix/);
    expect(r.costOfGoods.status).toBe("estimated");
  });

  it("chaîne de 3 inventaires : somme de 2 segments", () => {
    const c = run([inv("A", "2026-10-31", { food: "100" }), inv("B", "2026-11-15", { food: "200" }), inv("C", "2026-11-30", { food: "50" })],
      [buy("F1", "2026-11-05", "400"), buy("F2", "2026-11-15", "10"), buy("F3", "2026-11-16", "30")]);
    const seg = c.detail[0]!.segments;
    expect(seg.map((s) => s.consumption)).toEqual(["310.0000", "180.0000"]); // 100 + 410 − 200 ; 200 + 30 − 50
    expect(result(c).chargesByCategory.find((x) => x.category === "food")?.amountHt).toBe("490.00");
  });

  it("inventaires plus larges (25/10 → 05/12) : prorata aux jours, méthode « proratisée », fiabilité moyenne", () => {
    const c = run([inv("A", "2026-10-25", { food: "0" }), inv("B", "2026-12-05", { food: "0" })], [buy("F1", "2026-11-03", "4100.00")]);
    expect(c.detail[0]).toMatchObject({ method: "stock_variation_prorata", reliability: "medium" });
    const r = result(c);
    // 4 100 € sur 41 jours (26/10 → 05/12), 30 jours en novembre.
    expect(r.costOfGoods.value).toBe("3000.00");
    expect(r.cogsMethod.label).toMatch(/proratisée/);
    expect(r.costOfGoods.reliability).toBe("low"); // boissons absentes : marge surestimée
    expect(r.grossMargin.warnings.join(" ")).toMatch(/Boissons manquantes/);
  });

  it("aucun inventaire avant ou après : repli sur les achats à la date de facture, motif dans les alertes", () => {
    const c = run([inv("B", "2026-11-30", { food: "10" })], [buy("F1", "2026-11-03", "100.00"), buy("F0", "2026-10-30", "999.00")]);
    expect(c.detail[0]).toMatchObject({ method: "purchases", reason: expect.stringMatching(/aucun inventaire validé avant le 01\/11\/2026/) });
    expect(c.expenses.map((e) => [e.id, e.source])).toEqual([["F1", "purchase"]]);
    const r = result(c);
    expect(r.costOfGoods.value).toBe("100.00");
    expect(r.operatingResult.warnings.join(" ")).toMatch(/aucun inventaire validé avant/);
    expect(r.foodCostRatio.formula).toMatch(/achats à la date de facture/);
  });

  it("catégorie absente d'un inventaire : repli pour cette catégorie seulement", () => {
    const c = run([inv("A", "2026-10-31", { food: "100" }), inv("B", "2026-11-30", { food: "50", beverage: "20" })],
      [buy("F1", "2026-11-10", "200"), buy("W1", "2026-11-10", "80", "beverage")]);
    expect(c.detail[0]!.method).toBe("stock_variation");
    expect(c.detail[0]!.fallbackCategories).toEqual([{ category: "beverage", reason: "Boissons : achats à la date de facture (catégorie absente de l'inventaire du 31/10/2026)" }]);
    expect(c.expenses.map((e) => [e.category, e.source, e.amountHt])).toEqual([["food", "consumption", "250.0000"], ["beverage", "purchase", "80"]]);
    const r = result(c);
    expect(r.beverageCostRatio.formula).toMatch(/achats à la date de facture/);
    expect(r.foodCostRatio.formula).toMatch(/consommation/);
  });

  it("avoir déduit des achats (montant signé)", () => {
    const c = run([inv("A", "2026-10-31", { food: "100" }), inv("B", "2026-11-30", { food: "100" })], [buy("F1", "2026-11-10", "200.00"), buy("AV1", "2026-11-12", "-30.00")]);
    expect(c.detail[0]!.segments[0]!.consumption).toBe("170.0000");
  });

  it("consommation négative : conservée, alerte et fiabilité faible", () => {
    const c = run([inv("A", "2026-10-31", { food: "100", beverage: "10" }), inv("B", "2026-11-30", { food: "500", beverage: "10" })], [buy("F1", "2026-11-10", "50")]);
    expect(c.detail[0]!.segments[0]!.consumption).toBe("-350.0000");
    expect(c.detail[0]!.reliability).toBe("low");
    const r = result(c);
    expect(r.costOfGoods.reliability).toBe("low");
    expect(r.costOfGoods.warnings.join(" ")).toMatch(/Consommation négative.*vérifier les inventaires ou les avoirs/);
    expect(r.costOfGoods.value).toBe("-350.00");
    // Le résultat contient ce coût : sa fiabilité est plafonnée, et sa formule cite la méthode.
    expect(r.operatingResult.reliability).toBe("low");
    expect(r.operatingMargin.reliability).toBe("low");
    expect(r.operatingResult.formula).toMatch(/dont achats alimentaires et boissons : consommation = stock initial/);
  });

  it("deux établissements aux méthodes différentes : « mixed »", () => {
    const c = run([inv("A", "2026-10-31", { food: "0" }), inv("B", "2026-11-30", { food: "0" })], [buy("F1", "2026-11-10", "100"), buy("G1", "2026-11-10", "70", "food", "E2")], ["E1", "E2"]);
    expect(c.detail.map((d) => d.method)).toEqual(["stock_variation", "purchases"]);
    const r = result(c);
    expect(r.cogsMethod.method).toBe("mixed");
    expect(r.costOfGoods.value).toBe("170.00");
    expect(r.foodCostRatio.formula).toMatch(/consommation ou achats selon l'établissement/);
  });

  it("aucun flottant : montants en chaînes décimales, cohérents au centime avec Money", () => {
    const c = run([inv("A", "2026-10-31", { food: "0.10" }), inv("B", "2026-11-30", { food: "0.20" })], [buy("F1", "2026-11-10", "0.30")]);
    const e = c.expenses[0]!;
    expect(typeof e.amountHt).toBe("string");
    expect(Money.of(e.amountHt).toFixed()).toBe("0.20");
    expect(() => Money.of(0.1 as never)).toThrow();
  });
});

describe("Marge brute (FIN-MARGIN-001)", () => {
  it("sans ventes ou sans coût des marchandises : Donnée manquante, jamais 0", () => {
    const noSales = computeOperatingResult({ period: nov, now, isDemo: false, lastSyncAt: null, sales: [], expenses: [{ id: "e", category: "food", periodStart: "2026-11-01", periodEnd: "2026-11-30", amountHt: "10", status: "real_unvalidated" }] });
    expect(noSales.grossMargin).toMatchObject({ value: null, status: "missing" });
    const noCogs = computeOperatingResult({ period: nov, now, isDemo: false, lastSyncAt: null, sales: [sale("2026-11-02", "100")], expenses: [] });
    expect(noCogs.grossMargin).toMatchObject({ value: null, status: "missing" });
    expect(noCogs.costOfGoods).toMatchObject({ value: null, status: "missing" });
    expect(noCogs.grossMarginRate.value).toBeNull();
  });
});
