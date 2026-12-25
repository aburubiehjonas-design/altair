import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { monthPace, priceToGroupMargin, salesAnomalies } from "@/lib/ialtair/regles";

const TODAY = "2026-11-30"; // lundi
const days = (pairs: [string, string][]) => pairs.map(([date, revenueHt]) => ({ date, revenueHt }));

describe("salesAnomalies : même jour de semaine, 4 semaines de référence", () => {
  // Mardi 24/11 comparé aux mardis 17, 10, 03/11 et 27/10.
  const ref: [string, string][] = [
    ["2026-11-17", "1000.00"],
    ["2026-11-10", "1100.00"],
    ["2026-11-03", "900.00"],
    ["2026-10-27", "1000.00"],
  ];

  it("signale une baisse d'au moins 20 %", () => {
    const a = salesAnomalies(days([...ref, ["2026-11-24", "700.00"]]), TODAY);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ date: "2026-11-24", kind: "baisse", referenceDays: 4 });
    expect(a[0]!.reference.toFixed()).toBe("1000.00");
    expect(a[0]!.gapPct!.toString()).toBe("-30");
  });

  it("ne signale pas une baisse de 19,9 % ni un jour au-dessus de la moyenne", () => {
    expect(salesAnomalies(days([...ref, ["2026-11-24", "801.00"]]), TODAY)).toEqual([]);
    expect(salesAnomalies(days([...ref, ["2026-11-24", "1500.00"]]), TODAY)).toEqual([]);
  });

  it("jour sans vente alors que ce jour en a d'habitude : import manquant ou fermeture", () => {
    const a = salesAnomalies(days(ref), TODAY);
    expect(a).toEqual([
      expect.objectContaining({ date: "2026-11-24", kind: "aucune_vente", actual: null, gapPct: null }),
    ]);
  });

  it("moins de 3 jours de référence : aucune conclusion ; aujourd'hui n'est jamais analysé", () => {
    expect(
      salesAnomalies(
        days([
          ["2026-11-17", "1000.00"],
          ["2026-11-10", "1000.00"],
          ["2026-11-24", "100.00"],
        ]),
        TODAY,
      ),
    ).toEqual([]);
    const mondays: [string, string][] = [
      ["2026-11-23", "1000.00"],
      ["2026-11-16", "1000.00"],
      ["2026-11-09", "1000.00"],
    ];
    // Lundi 23/11 : références 16 et 09/11 seulement (2 < 3) ; lundi 30/11 = aujourd'hui, exclu.
    expect(salesAnomalies(days(mondays), TODAY)).toEqual([]);
  });

  it("additionne plusieurs lignes du même jour", () => {
    expect(salesAnomalies(days([...ref, ["2026-11-24", "450.00"], ["2026-11-24", "450.00"]]), TODAY)).toEqual([]);
  });
});

describe("monthPace", () => {
  it("reste à faire réparti sur les jours restants", () => {
    const p = monthPace({ target: "30000.00", actualToDate: "18000.00", elapsed: 20, daysInMonth: 30 })!;
    expect(p.remaining.toFixed()).toBe("12000.00");
    expect(p.daysLeft).toBe(10);
    expect(p.perDay.toFixed()).toBe("1200.00");
  });
  it("rien si objectif atteint, mois fini ou donnée absente", () => {
    expect(monthPace({ target: "100.00", actualToDate: "100.00", elapsed: 10, daysInMonth: 30 })).toBeNull();
    expect(monthPace({ target: "100.00", actualToDate: "10.00", elapsed: 30, daysInMonth: 30 })).toBeNull();
    expect(monthPace({ target: null, actualToDate: "10.00", elapsed: 3, daysInMonth: 30 })).toBeNull();
    expect(monthPace({ target: "100.00", actualToDate: null, elapsed: 3, daysInMonth: 30 })).toBeNull();
  });
});

describe("priceToGroupMargin", () => {
  it("prix qui rejoint la marge moyenne du groupe", () => {
    const p = priceToGroupMargin({
      unitPriceHt: Money.of("14.00"),
      unitCost: Money.of("6.50"),
      groupMargin: Money.of("9.20"),
    })!;
    expect(p.priceHt.toFixed()).toBe("15.70");
    expect(p.deltaHt.toFixed()).toBe("1.70");
    expect(
      priceToGroupMargin({ unitPriceHt: Money.of("16.00"), unitCost: Money.of("6.50"), groupMargin: Money.of("9.20") }),
    ).toBeNull();
  });
});
