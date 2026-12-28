import { describe, expect, it } from "vitest";
import {
  computeBreakEven,
  computeRevenueForecast,
  historyWindow,
  parseLever,
  recentSales,
  recentWindow,
  referenceDates,
  simulate,
  splitCharges,
  weekdayOf,
  type RevenueForecastInput,
  type SimulationLevers,
} from "@/lib/finance/forecast";
import { addDays } from "@/lib/finance/recurrence";

/** Tour 160 : prévision du vendredi 15 janvier 2027, seuil de rentabilité et simulateur, calculés à la main. */
const VENDREDI = "2027-01-15";
/** Même vendredi un an avant, trois semaines de chaque côté. */
const REFS = ["2025-12-26", "2026-01-02", "2026-01-09", "2026-01-16", "2026-01-23", "2026-01-30", "2026-02-06"];
const vente = (date: string, amountHt: string, covers: number | null = null, establishmentId = "e") => ({
  establishmentId,
  date,
  amountHt,
  covers,
  status: "real_validated" as const,
});
const resa = (covers: number, date = VENDREDI) => ({ establishmentId: "e", date, covers, bookings: 2 });
const prevoir = (plus: Partial<RevenueForecastInput>) =>
  computeRevenueForecast({
    period: { from: VENDREDI, to: VENDREDI },
    establishmentIds: ["e"],
    history: [],
    reservations: [],
    closures: [],
    lastSyncAt: null,
    isDemo: false,
    ...plus,
  });
const jour = (plus: Partial<RevenueForecastInput>) => {
  const d = prevoir(plus).days[0]!;
  return { ...d, valeurs: [d.low, d.revenue.value, d.high], alertes: d.revenue.warnings.slice(0, -1) };
};

describe("jours de référence et fenêtres lues", () => {
  it("un an avant, à trois semaines près, avec les jours voisins", () => {
    expect([weekdayOf(VENDREDI), weekdayOf("2027-01-17")]).toEqual([5, 0]);
    expect(referenceDates(VENDREDI)).toEqual(REFS);
    expect(historyWindow({ from: VENDREDI, to: VENDREDI })).toEqual({ from: "2025-12-23", to: "2026-02-09" });
    // 92 jours de prévision et 60 jours de ventes avant la période.
    expect(recentWindow(VENDREDI)).toEqual({ from: "2026-08-16", to: "2027-01-14" });
  });
  it("les 60 derniers jours vendus de chaque restaurant", () => {
    const v = (establishmentId: string, date: string) => ({ establishmentId, date });
    const a = [v("a", "2026-10-21"), v("a", "2026-10-22"), v("a", "2026-12-20"), v("a", "2026-12-01")];
    expect(recentSales([...a, v("b", "2026-05-01")]).map((r) => r.date)).toEqual([
      "2026-10-22",
      "2026-12-20",
      "2026-12-01",
      "2026-05-01",
    ]);
  });
});

describe("chiffre d'affaires prévu", () => {
  const DEUX = [vente(REFS[2]!, "900.00", 30), vente(REFS[4]!, "1100.00", 20)];
  it("moyenne et écart type, borne basse jamais négative", () => {
    const j = jour({ history: DEUX });
    expect(j.valeurs).toEqual(["900.00", "1000.00", "1100.00"]);
    expect(j.revenue.reliability).toBe("low");
    expect(j.alertes).toEqual(["Seulement 2 jours de référence : fourchette peu significative."]);
    // 0, 0 et 900 : moyenne 300, écart type racine de 180 000, soit 424,26.
    expect(jour({ history: [0, 1, 2].map((i) => vente(REFS[i]!, i === 2 ? "900.00" : "0.00")) }).valeurs).toEqual([
      "0.00",
      "300.00",
      "724.26",
    ]);
    expect(jour({ history: [vente(REFS[3]!, "500.00")] }).valeurs).toEqual(["500.00", "500.00", "500.00"]);
  });
  it("fiabilité moyenne à partir de cinq jours", () => {
    const n = (k: number) => jour({ history: REFS.slice(0, k).map((d) => vente(d, "1000.00")) });
    expect([n(5).revenue.reliability, n(5).alertes]).toEqual(["medium", []]);
    expect(n(4).revenue.reliability).toBe("low");
  });
  it("couverts réservés : 40 € par couvert, un plancher", () => {
    const avec = (covers: number, history = DEUX) => {
      const j = jour({ history, reservations: [resa(covers)] });
      return [...j.valeurs, j.drivenByReservations, j.byEstablishment[0]!.reservedRevenueHt];
    };
    expect(avec(20)).toEqual(["900.00", "1000.00", "1100.00", false, "800.00"]);
    expect(avec(23)).toEqual(["920.00", "1000.00", "1100.00", false, "920.00"]);
    expect(avec(25)).toEqual(["1000.00", "1000.00", "1100.00", false, "1000.00"]);
    expect(avec(30)).toEqual(["1200.00", "1200.00", "1200.00", true, "1200.00"]);
    const suivi = jour({ history: DEUX, reservations: [resa(30)] });
    expect(suivi.byEstablishment[0]!.habitual).toEqual({ central: "1000.00", low: "900.00", high: "1100.00" });
    expect([suivi.reservedCovers, suivi.bookings]).toEqual([30, 2]);
    expect(suivi.alertes.at(-1)).toContain("la prévision suit les réservations");
    // Couverts inconnus ou à zéro : ces jours ne servent pas au prix moyen (900 ÷ 30 = 30 €).
    for (const covers of [null, 0])
      expect(avec(20, [DEUX[0]!, vente(REFS[4]!, "1100.00", covers)]).at(-1)).toBe("600.00");
    expect(avec(20, [vente(REFS[3]!, "1100.00")]).at(-1)).toBeNull();
  });
  it("fermeture notée : zéro, dit à l'écran", () => {
    const j = jour({ history: DEUX, closures: [{ establishmentId: "e", date: VENDREDI }], reservations: [resa(4)] });
    expect([...j.valeurs, j.closed, j.revenue.reliability]).toEqual(["0.00", "0.00", "0.00", true, "medium"]);
    expect(j.alertes).toEqual([expect.stringContaining("Fermeture notée")]);
    expect(j.reservedCovers).toBe(4);
  });
});

describe("jour de fermeture reconnu", () => {
  const voisins = (ecart: number) => REFS.map((r) => vente(addDays(r, ecart), "1000.00"));
  const recentes = (...dates: string[]) => ({ recent: dates.map((date) => ({ establishmentId: "e", date })) });
  it("jamais ouvert le vendredi alors que la semaine tournait, à trois jours près", () => {
    for (const ecart of [3, -3, 1]) {
      const j = jour({ history: voisins(ecart) });
      expect([j.revenue.value, j.closed]).toEqual(["0.00", true]);
      expect(j.alertes).toEqual([expect.stringContaining("Aucune vente le vendredi")]);
    }
    const loin = voisins(3).slice(1);
    expect(jour({ history: loin }).revenue.value).toBeNull();
    expect(jour({ history: [] }).alertes).toEqual([
      "Aucune vente importée sur les jours de référence (26/12/2025 → 06/02/2026) pour 1 établissement : prévision impossible.",
    ]);
  });
  it("deux vendredis récents ou une réservation : pas fermé ; un seul vendredi : exception", () => {
    const history = voisins(1);
    expect(jour({ history, ...recentes("2026-12-11", "2026-12-18") }).revenue.value).toBeNull();
    expect(jour({ history, ...recentes("2026-12-18", "2026-12-18") }).closed).toBe(true);
    expect(jour({ history, reservations: [resa(1)] }).revenue.value).toBeNull();
    expect(jour({ history, reservations: [resa(0)] }).closed).toBe(true);
    // Un vendredi vendu l'an dernier : il vaut pour la même date, pas pour une semaine voisine.
    expect(jour({ history: [...history, vente(REFS[2]!, "700.00")] }).closed).toBe(true);
    expect(jour({ history: [...history, vente(REFS[3]!, "700.00")] }).revenue.value).toBe("700.00");
  });
  it("fermé le vendredi depuis six semaines, ouvert un vendredi sur deux l'an dernier", () => {
    // Du lundi 9 novembre au dimanche 20 décembre 2026 : six vendredis, du 13 novembre au 18 décembre.
    const jours = Array.from({ length: 42 }, (_, i) => addDays("2026-11-09", i));
    const vendredis = jours.filter((d) => weekdayOf(d) === 5);
    const cas = (ouverts: number, anDernier: number, sans: string[] = []) => {
      const dates = [...jours.filter((d) => weekdayOf(d) !== 5 && !sans.includes(d)), ...vendredis.slice(0, ouverts)];
      return jour({
        history: REFS.map((d) => vente(d, "1000.00")),
        ...recentes(...dates),
        recentLastYear: vendredis.slice(0, anDernier).map((d) => ({ establishmentId: "e", date: addDays(d, -364) })),
      });
    };
    expect(cas(0, 3).revenue.value).toBe("0.00");
    expect(cas(0, 3).alertes).toEqual([expect.stringContaining("Ouvert le vendredi l'an dernier")]);
    expect(cas(1, 3).closed).toBe(true);
    expect(cas(2, 3).revenue.value).toBe("1000.00");
    expect(cas(0, 2).revenue.value).toBe("1000.00");
    // La première des six semaines sans aucune vente : on ne conclut pas.
    expect(cas(0, 6, jours.slice(0, 7)).revenue.value).toBe("1000.00");
  });
});

describe("total de la période", () => {
  it("deux jours et deux restaurants ; un jour manquant : pas de total", () => {
    const period = { from: VENDREDI, to: "2027-01-16" };
    const samedi = REFS.slice(0, 5).map((d) => vente(addDays(d, 1), "2000.00"));
    const history = [vente(REFS[3]!, "1000.00"), ...samedi];
    const deux = prevoir({ period, history });
    expect([deux.total.value, deux.totalLow, deux.totalHigh, deux.total.reliability]).toEqual([
      "3000.00",
      "3000.00",
      "3000.00",
      "low",
    ]);
    const autre = [...REFS, ...REFS.map((d) => addDays(d, 1))].map((d) => vente(d, "10.00", null, "f"));
    const partiel = prevoir({ period, history: [...samedi, ...autre], establishmentIds: ["e", "f"] });
    expect(partiel.days.map((d) => d.revenue.value)).toEqual([null, "2010.00"]);
    expect([partiel.total.value, partiel.totalLow, partiel.knownDays, partiel.knownTotal]).toEqual([
      null,
      null,
      1,
      "2010.00",
    ]);
    expect(partiel.total.warnings[0]).toBe("1 jour sans prévision possible : total non calculé.");
    expect(prevoir({}).knownTotal).toBeNull();
    const reserve = prevoir({ period, history, reservations: [resa(4), resa(3, "2027-01-16")] });
    expect(reserve.reservedCovers).toBe(7);
  });
  it("92 jours au plus", () => {
    const jours = (n: number) => () => prevoir({ period: { from: VENDREDI, to: addDays(VENDREDI, n - 1) } });
    expect(jours(92)().days).toHaveLength(92);
    expect(jours(93)).toThrow("92 jours");
  });
});

describe("seuil de rentabilité", () => {
  const charge = (category: string, amountHt: string) =>
    ({ category, amountHt }) as Parameters<typeof splitCharges>[0][number];
  const VARIABLES = [
    charge("food", "6000"),
    charge("beverage", "2000"),
    charge("bank_fees", "500"),
    charge("platform_commissions", "300"),
    charge("franchise_royalties", "200"),
  ];
  const seuil = (fixe: string, revenueHt: string | null = "30000", variables = VARIABLES) =>
    computeBreakEven({
      period: { from: "2026-06-01", to: "2026-06-30" },
      revenueHt,
      revenueStatus: "real_validated",
      chargesByCategory: [...variables, ...(fixe ? [charge("rent", fixe)] : [])],
      lastSyncAt: null,
      isDemo: false,
    });
  const lu = (b: ReturnType<typeof seuil>) => [
    b.breakEvenRevenue.value,
    b.safetyMargin.value,
    b.reached,
    b.breakEvenDay,
    b.breakEvenDate,
  ];
  it("9 000 € variables sur 30 000 € : 70 % de marge", () => {
    const b = seuil("14000");
    expect([b.fixedCharges.value, b.variableCharges.value, b.contributionMarginRate.value]).toEqual([
      "14000.00",
      "9000.00",
      "70.00",
    ]);
    // 14 000 ÷ 0,7 = 20 000, atteint le vingtième jour à 1 000 € par jour.
    expect(lu(b)).toEqual(["20000.00", "33.33", true, 20, "2026-06-20"]);
    expect(lu(seuil("14000.70"))).toEqual(["20001.00", "33.33", true, 21, "2026-06-21"]);
    expect(lu(seuil("21000"))).toEqual(["30000.00", "0.00", true, 30, "2026-06-30"]);
    expect(lu(seuil("21007"))).toEqual(["30010.00", "-0.03", false, null, null]);
    expect(lu(seuil("0.70"))).toEqual(["1.00", "100.00", true, 1, "2026-06-01"]);
  });
  it("rien d'inventé sans charge, sans vente ou à perte", () => {
    const vide = [null, null, null, null, null];
    expect(lu(seuil("", "30000", []))).toEqual(vide);
    expect(seuil("", "30000", []).variableCharges.value).toBeNull();
    expect(lu(seuil(""))).toEqual(vide);
    expect(seuil("").breakEvenRevenue.warnings[0]).toContain("Aucune charge fixe connue");
    for (const ca of [null, "0", "-10"]) expect(lu(seuil("14000", ca))).toEqual(vide);
    expect(seuil("14000", null).fixedCharges.status).toBe("missing");
    const perte = seuil("14000", "9000");
    expect([perte.contributionMarginRate.value, perte.breakEvenRevenue.value]).toEqual(["0.00", null]);
    expect(perte.contributionMarginRate.warnings[0]).toContain("dépassent le CA");
    expect(seuil("14000", "9001").breakEvenRevenue.value).toBe("126014000.00");
    expect(seuil("14000").contributionMarginRate.warnings[0]).not.toContain("dépassent");
  });
});

describe("simulateur", () => {
  const charges = [
    ["food", "2500"],
    ["beverage", "500"],
    ["bank_fees", "100"],
    ["payroll", "3500"],
    ["rent", "2000"],
  ].map(([category, amountHt]) => ({ category, amountHt })) as Parameters<typeof simulate>[0]["chargesByCategory"];
  const simuler = (levers: SimulationLevers, plus: object = {}) => {
    const s = simulate(
      {
        period: { from: "2026-06-01", to: "2026-06-30" },
        revenueHt: "10000",
        covers: 250,
        revenueStatus: "real_validated",
        chargesByCategory: charges,
        lastSyncAt: null,
        isDemo: false,
        ...plus,
      },
      levers,
    );
    return {
      neutral: s.neutral,
      ...Object.fromEntries(s.lines.map((l) => [l.key, [l.base.value, l.simulated.value, l.delta]])),
    };
  };
  it("prix + 10 %, couverts - 20 %, salaires + 5 %, loyer + 100 €", () => {
    expect(simuler({ pricePct: "10", coversPct: "-20", payrollPct: "5", fixedDeltaHt: "100" })).toEqual({
      neutral: false,
      revenue: ["10000.00", "8800.00", "-1200.00"],
      covers: ["250", "200", "-50"],
      cogs: ["3000.00", "2400.00", "-600.00"],
      food_cost: ["30.00", "27.27", "-2.73"],
      payroll: ["3500.00", "3675.00", "175.00"],
      // Commissions : 100 € sur 10 000 €, 88 € sur 8 800 €.
      fixed: ["2100.00", "2188.00", "88.00"],
      result: ["1400.00", "537.00", "-863.00"],
      margin: ["14.00", "6.10", "-7.90"],
      // 5 500 ÷ 0,69 ; 5 775 × 8 800 ÷ 6 312.
      break_even: ["7971.01", "8051.33", "80.32"],
    });
  });
  it("coût nourriture visé, aucun levier, chiffre d'affaires inconnu", () => {
    expect(simuler({ foodCostPct: "25", pricePct: "10" })).toMatchObject({ cogs: ["3000.00", "2750.00", "-250.00"] });
    const neutre = simuler({ pricePct: "" });
    expect(neutre).toMatchObject({ neutral: true, result: ["1400.00", "1400.00", "0.00"] });
    for (const revenueHt of [null, "0"])
      expect(simuler({}, { revenueHt, covers: null })).toMatchObject({
        revenue: [null, null, null],
        covers: [null, null, null],
        payroll: [null, null, null],
      });
    expect(simuler({ foodCostPct: "100" })).toMatchObject({ break_even: ["7971.01", null, null] });
    expect(simuler({ coversPct: "-99.9" })).toMatchObject({ covers: ["250", "0", "-250"] });
    expect(simuler({ coversPct: "1" })).toMatchObject({ covers: ["250", "253", "3"] });
  });
  it("leviers aux bornes", () => {
    const lu = (cle: keyof SimulationLevers, v: string) => parseLever(cle, v)?.toFixed() ?? null;
    expect([lu("pricePct", "-90"), lu("pricePct", "300"), lu("coversPct", "-100"), lu("coversPct", "300")]).toEqual([
      "-90",
      "300",
      "-100",
      "300",
    ]);
    expect([
      lu("foodCostPct", "0"),
      lu("foodCostPct", "100"),
      lu("payrollPct", "-100"),
      lu("payrollPct", "300"),
    ]).toEqual(["0", "100", "-100", "300"]);
    expect([lu("fixedDeltaHt", "-10 000 000"), lu("fixedDeltaHt", "10000000"), lu("pricePct", " +3 % ")]).toEqual([
      "-10000000",
      "10000000",
      "3",
    ]);
    const refuses: [keyof SimulationLevers, string][] = [
      ["pricePct", "-90.01"],
      ["pricePct", "300.01"],
      ["coversPct", "-100.01"],
      ["coversPct", "300.01"],
      ["foodCostPct", "-0.01"],
      ["foodCostPct", "100.01"],
      ["payrollPct", "-100.01"],
      ["payrollPct", "300.01"],
      ["fixedDeltaHt", "10000000.01"],
      ["fixedDeltaHt", "-10000000.01"],
    ];
    for (const [cle, v] of refuses) expect(() => parseLever(cle, v)).toThrow("entre");
    expect(() => parseLever("pricePct", "abc")).toThrow("nombre invalide");
    expect([parseLever("pricePct", null), lu("pricePct", "")]).toEqual([null, null]);
  });
});
