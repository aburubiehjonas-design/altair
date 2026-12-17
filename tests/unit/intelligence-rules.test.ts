import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import {
  annualize,
  impactFigure,
  monthPace,
  priceToGroupMargin,
  rankRecommendations,
  salesAnomalies,
  salesAnomalyText,
  totalImpact,
  type Recommendation,
} from "@/lib/intelligence/rules";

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
    expect(salesAnomalyText(a[0]!, "Le Bistrot").title).toBe("Le Bistrot : mardi 24/11/2026 en baisse de 30 %");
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
    expect(salesAnomalyText(a[0]!, "X").action).toMatch(/importé/);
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

describe("priceToGroupMargin et annualize", () => {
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
  it("ramène 90 jours à 365", () => {
    expect(annualize(Money.of("900.00"), 90).toFixed()).toBe("3650.00");
    expect(() => annualize(Money.of("1"), 0)).toThrow();
  });
});

describe("classement et total", () => {
  const fig = (v: string | null) =>
    impactFigure({
      key: "k",
      label: "l",
      value: v === null ? null : Money.of(v),
      formula: "f",
      sources: [],
      period: { from: TODAY, to: TODAY },
      reliability: "medium",
      isDemo: false,
    });
  const reco = (id: string, severity: Recommendation["severity"], impact: string | null): Recommendation => ({
    id,
    domain: "achats",
    severity,
    title: id,
    finding: "",
    action: "",
    impact: impact === null ? null : fig(impact),
    hypotheses: [],
    confidence: "moyenne",
    sources: [],
    href: "/",
    establishment: null,
  });
  it("gravité d'abord, puis impact décroissant, impacts absents en dernier", () => {
    const r = rankRecommendations([
      reco("c", "conseil", "5000.00"),
      reco("i1", "important", "100.00"),
      reco("i2", "important", null),
      reco("i3", "important", "900.00"),
      reco("u", "urgent", null),
    ]);
    expect(r.map((x) => x.id)).toEqual(["u", "i3", "i1", "i2", "c"]);
  });
  it("total : somme des impacts chiffrés, null s'il n'y en a aucun (jamais 0 inventé)", () => {
    expect(
      totalImpact([reco("a", "conseil", "10.50"), reco("b", "conseil", null), reco("c", "conseil", "4.50")])!.toFixed(),
    ).toBe("15.00");
    expect(totalImpact([reco("b", "conseil", null)])).toBeNull();
  });
  it("Figure : estimée avec mention, ou manquante", () => {
    expect(fig("12.00")).toMatchObject({ status: "estimated", value: "12.00", validation: "not_validated" });
    expect(fig("12.00").warnings.join(" ")).toMatch(/pas un résultat comptable/);
    expect(fig(null)).toMatchObject({ status: "missing", value: null, reliability: "none" });
  });
});
