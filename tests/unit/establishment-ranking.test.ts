import { describe, expect, it } from "vitest";
import { Money, type Figure } from "@/lib/finance";
import {
  COMPARISON_KPIS,
  comparisonFlags,
  rankEstablishments,
  shareOfRevenue,
  weekChange,
  weeklyDigestText,
  type ComparisonRow,
} from "@/lib/purchasing/establishment-ranking";

const P = { from: "2026-11-30", to: "2026-12-06" };
const fig = (value: string | null, unit: Figure["unit"] = "EUR"): Figure => ({
  key: "k",
  label: "Montant",
  value,
  unit,
  status: value === null ? "missing" : "estimated",
  reliability: value === null ? "none" : "medium",
  formula: "f",
  sources: ["s"],
  period: P,
  lastSyncAt: null,
  computedAt: "",
  validation: "not_validated",
  evidence: [],
  warnings: [],
  isDemo: false,
});
const row = (id: string, _food: string | null, _gap: string | null = null): ComparisonRow =>
  ({
    establishmentId: id,
    name: id,
    revenue: fig("1000.00"),
    stockGapPeriod: null,
    figures: Object.fromEntries(COMPARISON_KPIS.map((k) => [k.key, fig(null)])) as ComparisonRow["figures"] & object,
  }) as ComparisonRow;
const withFood = (id: string, food: string | null, gap: string | null = null) => {
  const r = row(id, food);
  r.figures.foodCost = fig(food, "percent");
  r.figures.stockGap = fig(gap);
  return r;
};

describe("classement des établissements", () => {
  it("ratio matière croissant ; sans ratio : après, sans rang", () => {
    const r = rankEstablishments([withFood("C", null), withFood("B", "31.5"), withFood("A", "28.0")]);
    expect(r.map((x) => [x.name, x.rank])).toEqual([
      ["A", 1],
      ["B", 2],
      ["C", null],
    ]);
  });
  it("ventes incomplètes entre deux inventaires : écart de stock ni comparé ni coloré (C19-127)", () => {
    const biased = { ...withFood("A", null, "900.00"), stockSalesIncomplete: true };
    const rows = [biased, withFood("B", null, "120.00"), withFood("C", null, "40.00")];
    const f = comparisonFlags(rows).stockGap;
    expect([f.get("A"), f.get("B"), f.get("C")]).toEqual([undefined, "worst", "best"]);
    expect(rankEstablishments(rows).map((x) => x.name)).toEqual(["C", "B", "A"]);
  });
  it("factures incomplètes : ratio affiché mais ni classé ni « meilleur » (C03-046)", () => {
    const low = { ...withFood("A", "0.3"), purchasesIncomplete: true };
    const rows = [low, withFood("B", "31.5"), withFood("C", "28.0")];
    expect(rankEstablishments(rows).map((x) => [x.name, x.rank])).toEqual([
      ["C", 1],
      ["B", 2],
      ["A", null],
    ]);
    const f = comparisonFlags(rows).foodCost;
    expect(f.get("A")).toBeUndefined();
    expect(f.get("C")).toBe("best");
  });
  it("ventes en retard : ratio trop haut, ni classé ni « moins bon », et dit dans l'e-mail (C19-124)", () => {
    const late = { ...withFood("A", "80"), salesLateSince: "2026-12-02" };
    const rows = [late, withFood("B", "31.5"), withFood("C", "28.0")];
    expect(rankEstablishments(rows).map((x) => [x.name, x.rank])).toEqual([
      ["C", 1],
      ["B", 2],
      ["A", null],
    ]);
    expect(comparisonFlags(rows).foodCost.get("A")).toBeUndefined();
    expect(comparisonFlags(rows).foodCost.get("B")).toBe("worst");
  });
  it("écart de stock comparé en valeur absolue", () => {
    const f = comparisonFlags([withFood("A", "30", "-200.00"), withFood("B", "30", "50.00")]);
    expect(f.stockGap.get("B")).toBe("best");
    expect(f.stockGap.get("A")).toBe("worst");
    expect(f.foodCost.size).toBe(0); // valeurs égales : ni meilleur ni moins bon
  });
  it("écart de livraison : une livraison juste n'est jamais « moins bonne » qu'une livraison incomplète (C03-170)", () => {
    const gaps = (id: string, v: string) => {
      const r = withFood(id, "30");
      return { ...r, figures: { ...r.figures, supplierGaps: fig(v) } };
    };
    const f = comparisonFlags([gaps("A", "0.00"), gaps("B", "-6.00")]).supplierGaps;
    expect([f.get("A"), f.get("B")]).toEqual(["best", "worst"]);
  });
  it("C03-019 : un montant d'achats ou de pertes suit la taille du restaurant, il n'est jamais « meilleur »", () => {
    const big = withFood("A", "30"),
      small = withFood("B", "30");
    const f = comparisonFlags([
      { ...big, figures: { ...big.figures, purchases: fig("90000.00"), losses: fig("300.00"), lossRate: fig("0.3") } },
      {
        ...small,
        figures: { ...small.figures, purchases: fig("9000.00"), losses: fig("90.00"), lossRate: fig("1.0") },
      },
    ]);
    expect(f.purchases.size).toBe(0);
    expect(f.losses.size).toBe(0);
    expect(f.lossRate.get("A")).toBe("best"); // le ratio, lui, se compare
  });
  it("part du CA : décimal exact, CA absent = Donnée manquante", () => {
    expect(shareOfRevenue("x", "Pertes / CA", fig("33.33"), fig("1000.00")).value).toBe("3.3");
    const m = shareOfRevenue("x", "Pertes / CA", fig("33.33"), fig(null));
    expect(m.value).toBeNull();
    expect(m.status).toBe("missing");
    expect(shareOfRevenue("x", "Pertes / CA", fig("10.00"), fig("0.00")).value).toBeNull();
  });
  it("évolution sur une semaine", () => {
    expect(weekChange(fig("110.00"), fig("100.00"))).toBe(" (+10 % sur une semaine)");
    expect(weekChange(fig("110.00"), fig(null))).toBe("");
    // Factures d'une semaine contre livraisons de l'autre : pas une évolution (C03-166).
    expect(weekChange(fig("110.00"), { ...fig("100.00"), formula: "réceptions" })).toBe("");
  });
  it("texte du résumé : Donnée manquante, jamais 0 inventé", () => {
    const t = weeklyDigestText(
      {
        organizationName: "Test",
        week: P,
        link: null,
        supplierGaps: [
          { establishmentName: "A", supplierName: "Primeur", summary: "1 prix différent", overchargedHt: "9.00" },
          { establishmentName: "A", supplierName: "Crèmerie", summary: "1 manquant", overchargedHt: "0.00" },
        ],
        priceRises: [{ establishmentName: "A", itemName: "Beurre", pct: "12.5", supplier: "Crèmerie" }],
        credits: null,
        establishments: [
          {
            name: "A",
            purchases: fig(null),
            previousPurchases: fig("10.00"),
            foodCost: null,
            losses: null,
            stockGap: null,
            stockGapPeriod: null,
          },
        ],
      },
      "Jonas",
    );
    expect(t.subject).toBe("Résumé Achats : semaine du 30/11/2026");
    // C16-246 : ni « Donnée manquante HT », ni « ratio matière Donnée manquante ».
    expect(t.text).toContain("- A : Donnée manquante\n");
    expect(t.text).not.toMatch(/Donnée manquante HT|[a-zé] Donnée manquante/);
    expect(t.text).toContain("Beurre : +12,5 % chez Crèmerie");
    // Seul le montant facturé en trop est à réclamer ; un manque non facturé n'a pas de montant (C03-172).
    expect(t.text).toMatch(/Primeur : 1 prix différent \(9,00\s€ HT à réclamer\)/);
    expect(t.text).toMatch(/Crèmerie : 1 manquant\n/);
    expect(t.text).toContain("AVOIRS EN ATTENTE\n- Donnée manquante.");
  });
  it("ventes en retard et écart de stock non jugé : dits dans l'e-mail (C19-124, C19-127)", () => {
    const t = weeklyDigestText(
      {
        organizationName: "Groupe",
        week: P,
        link: null,
        supplierGaps: [],
        priceRises: [],
        credits: null,
        establishments: [
          {
            name: "A",
            purchases: fig("10.00"),
            previousPurchases: fig(null),
            foodCost: fig("80.0", "percent"),
            receivedAhead: Money.of("300"),
            salesLateSince: "2026-12-02",
            losses: null,
            stockGap: fig("900.00"),
            stockGapPeriod: P,
            stockSalesIncomplete: true,
          },
        ],
      },
      "Alex",
    );
    expect(t.text).toMatch(/10,00\s€ HT de factures, pour 300,00\s€ HT de livraisons reçues/);
    expect(t.text).toContain("ventes reçues jusqu'au 02/12/2026 seulement : ratio trop haut");
    expect(t.text).toContain("ventes incomplètes : écart sans doute trop haut");
  });
});
