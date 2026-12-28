import { describe, expect, it } from "vitest";
import { computeOperatingResult, type ExpenseInput, type SaleInput } from "@/lib/finance";

/** Résultat estimé : ce qui est compté, d'où il vient et la confiance affichée. Attendus calculés à la main. */
const period = { from: "2026-11-01", to: "2026-11-30" };
const vente = (date: string, ht: string, o: Partial<SaleInput> = {}): SaleInput => ({
  id: `v-${date}`,
  businessDate: date,
  amountHt: ht,
  amountTtc: ht,
  covers: 1,
  status: "real_validated" as SaleInput["status"],
  batchId: "b1",
  ...o,
});
const charge = (category: ExpenseInput["category"], ht: string, o: Partial<ExpenseInput> = {}): ExpenseInput => ({
  id: `c-${category}`,
  category,
  periodStart: period.from,
  periodEnd: period.to,
  amountHt: ht,
  status: "real_unvalidated",
  ...o,
});
const calcul = (
  sales: SaleInput[],
  expenses: ExpenseInput[],
  o: Partial<Parameters<typeof computeOperatingResult>[0]> = {},
) =>
  computeOperatingResult({
    period,
    sales,
    expenses,
    lastSyncAt: null,
    isDemo: false,
    now: "2026-12-01T00:00:00.000Z",
    ...o,
  });
const tousLesJours = (jours = 30) =>
  Array.from({ length: jours }, (_, i) => vente(`2026-11-${String(i + 1).padStart(2, "0")}`, "100.00"));
const essentielles = (["food", "beverage", "payroll", "rent", "energy"] as const).map((c) => charge(c, "300.00"));

describe("confiance affichée", () => {
  it.each([
    ["tous les jours et toutes les catégories", 30, 5, "high"],
    ["un jour sans vente", 29, 5, "medium"],
    ["une catégorie absente", 30, 4, "medium"],
    ["deux catégories absentes", 30, 3, "medium"],
    ["trois catégories absentes", 30, 2, "low"],
  ])("%s : %i jours, %i catégories : %s", (_, jours, categories, attendu) => {
    const r = calcul(tousLesJours(jours), essentielles.slice(0, categories));
    expect(r.operatingResult.reliability).toBe(attendu);
    expect(r.salesDaysCovered).toBe(jours);
    expect(r.operatingResult.warnings.some((w) => w.startsWith("Ventes présentes sur"))).toBe(jours < 30);
  });
});

describe("ventes", () => {
  it("premier et dernier jour comptés, la veille et le lendemain non", () => {
    const r = calcul(
      [vente("2026-10-31", "1"), vente("2026-11-01", "10"), vente("2026-11-30", "100"), vente("2026-12-01", "1000")],
      essentielles,
    );
    expect(r.revenueHt.value).toBe("110.00");
    expect(r.dailyRevenueHt).toHaveLength(30);
    expect([r.dailyRevenueHt[0]!.amountHt, r.dailyRevenueHt[29]!.amountHt]).toEqual(["10.00", "100.00"]);
  });

  it("deux ventes le même jour s'additionnent dans la courbe", () => {
    const r = calcul([vente("2026-11-05", "12.30"), vente("2026-11-05", "7.70", { id: "v2" })], essentielles);
    expect(r.dailyRevenueHt[4]).toEqual({ date: "2026-11-05", amountHt: "20.00" });
    expect(r.salesDaysCovered).toBe(1);
  });

  it("chiffre d'affaires du comptable : il couvre le mois, sans remplir la courbe des jours", () => {
    const compta = vente("2026-11-30", "3000", { fromBooks: true, batchId: "compta", covers: null });
    const seul = calcul([compta], essentielles);
    expect(seul.revenueFromBooks).toBe("all");
    expect(seul.salesDaysCovered).toBe(30);
    expect(seul.dailyRevenueHt.every((d) => d.amountHt === "0.00")).toBe(true);
    expect(seul.revenueHt.sources).toEqual(["Pennylane › balance du comptable (comptes 70)"]);
    expect(seul.revenueHt.evidence).toEqual([]);
    // Caisse et comptable le même mois : seuls les jours de caisse sont dits couverts.
    const mixte = calcul([compta, vente("2026-11-05", "50")], essentielles);
    expect(mixte.revenueFromBooks).toBe("some");
    expect(mixte.salesDaysCovered).toBe(1);
    expect(mixte.revenueHt.sources).toHaveLength(2);
    expect(mixte.revenueHt.evidence).toEqual(["import:b1"]);
    expect(calcul([vente("2026-11-05", "50")], essentielles).revenueFromBooks).toBeNull();
  });
});

describe("charges", () => {
  it("une charge à cheval ne compte que pour ses jours, et une charge en deux échéances reste une charge", () => {
    const r = calcul(tousLesJours(), [
      // Trimestre de 92 jours, 30 en novembre : 920 × 30 / 92 = 300.
      charge("rent", "920", { periodStart: "2026-10-01", periodEnd: "2026-12-31" }),
      charge("rent", "50", { periodStart: "2026-11-10", periodEnd: "2026-11-10" }),
      charge("rent", "9999", { id: "avant", periodStart: "2026-10-01", periodEnd: "2026-10-31" }),
    ]);
    expect(r.chargesByCategory.find((c) => c.category === "rent")).toMatchObject({ amountHt: "350.00", entries: 1 });
    expect(r.chargesHt.value).toBe("350.00");
  });

  it("part prévue : ramenée aux jours, écrite avec une virgule", () => {
    const r = calcul(tousLesJours(), [
      ...essentielles,
      charge("other", "920", { status: "forecast", periodStart: "2026-10-01", periodEnd: "2026-12-31" }),
    ]);
    expect(r.operatingResult.warnings.join(" ")).toContain("Dont 300,00 € HT de charges prévisionnelles");
  });

  it("chaque origine a sa source, et sa preuve porte le bon nom", () => {
    const r = calcul(tousLesJours(), [
      charge("food", "10", { id: "f1", source: "purchase" }),
      charge("beverage", "10", { id: "conso:i1:i2:beverage", source: "consumption" }),
      charge("payroll", "10", { id: "masse:r1:2026-11-01:2026-11-30", source: "payroll_estimate" }),
      charge("rent", "10", { id: "loyer" }),
      charge("energy", "10", { id: "pennylane:p1:energy", source: "pennylane" }),
      charge("bank_fees", "10", { id: "frais:1", source: "fee_estimate" }),
      charge("other", "10", { id: "dotation:1", source: "depreciation_estimate" }),
      charge("taxes", "10", { id: "compta64", source: "books_payroll" }),
    ]);
    expect(r.chargesHt.evidence).toEqual([
      "achat:f1",
      "inventaire:i1",
      "inventaire:i2",
      "masse-salariale:r1:2026-11-01:2026-11-30",
      "charge:loyer",
      "pennylane:p1:energy",
      "frais:1",
      "dotation:1",
      "compta64",
    ]);
    const sources = r.chargesHt.sources.join("\n");
    for (const mot of [
      "Charges saisies",
      "Factures et avoirs d'achat",
      "Inventaires validés — module ALTAIR Stocks",
      "module ALTAIR Équipe",
      "Factures fournisseurs Pennylane",
      "Commissions et redevances calculées",
      "comptes 64",
      "Registre des immobilisations",
    ])
      expect(sources, mot).toContain(mot);
    expect(calcul(tousLesJours(), [charge("rent", "10")]).chargesHt.sources).toEqual([
      "Charges saisies — module ALTAIR Finance",
    ]);
  });

  it("intérim facturé : annoncé comme compté en plus, seulement s'il vient d'une facture de personnel", () => {
    const dit = (e: ExpenseInput) =>
      calcul(tousLesJours(), [e]).operatingResult.warnings.some((w) => w.includes("(intérim)"));
    expect(dit(charge("payroll", "10", { source: "purchase" }))).toBe(true);
    expect(dit(charge("food", "10", { source: "purchase" }))).toBe(false);
    expect(dit(charge("payroll", "10"))).toBe(false);
  });

  it("double comptage : seul ce qui est écarté est additionné et annoncé", () => {
    const signal = (id: string, amountHt: string, excluded: boolean) =>
      ({ id, category: "food", amountHt, excluded, confidence: "probable", reason: "x", invoiceIds: [] }) as never;
    const r = calcul(tousLesJours(), essentielles, {
      doubleCount: [signal("a", "100.50", true), signal("b", "20.25", true), signal("c", "999", false)],
    });
    const w = r.operatingResult.warnings.find((x) => x.includes("double comptage"))!;
    expect(w.replace(/\s/g, " ")).toContain(
      "2 charges exclues pour double comptage probable avec les factures d'achat : 120,75 € HT",
    );
    expect(r.excludedExpenses).toHaveLength(2);
  });
});
