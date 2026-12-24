import { describe, expect, it } from "vitest";
import {
  FinancialInputError,
  computeBreakEven,
  computeRevenueForecast,
  historyWindow,
  parseLever,
  referenceDates,
  simulate,
  weekdayOf,
  type DailyActual,
  type SimulationBase,
} from "@/lib/finance";

const E = "est-1";
const NOW = "2026-11-30T10:00:00.000Z";
const day = (date: string, amountHt: string, covers: number | null = null): DailyActual => ({
  establishmentId: E,
  date,
  amountHt,
  covers,
  status: "real_unvalidated",
});

describe("FIN-FORECAST-001 : prévision du CA par jour", () => {
  it("jours de référence : même jour de semaine, J − 364 ± 3 semaines", () => {
    const refs = referenceDates("2026-12-04");
    expect(refs).toHaveLength(7);
    expect(refs[3]).toBe("2025-12-05");
    expect(refs.every((r) => weekdayOf(r) === weekdayOf("2026-12-04"))).toBe(true);
    expect(historyWindow({ from: "2026-12-04", to: "2026-12-10" })).toEqual({
      // 3 jours de plus de chaque côté : ils servent à reconnaître un jour de fermeture (C19-006).
      from: "2025-11-11",
      to: "2026-01-04",
    });
  });

  it("moyenne, écart type et fourchette en décimal exact", () => {
    // Vendredi 04/12/2026 : références 14/11 … 26/12/2025. Quatre jours connus : 1 000, 1 200, 800, 1 000 → moyenne 1 000, σ = √20 000 ≈ 141,42.
    const history = [
      day("2025-11-14", "1000"),
      day("2025-11-21", "1200"),
      day("2025-11-28", "800"),
      day("2025-12-05", "1000"),
      day("2025-12-06", "99999"),
    ];
    const f = computeRevenueForecast({
      period: { from: "2026-12-04", to: "2026-12-04" },
      establishmentIds: [E],
      history,
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    const d = f.days[0]!;
    expect(d.revenue).toMatchObject({ value: "1000.00", status: "forecast", reliability: "low", unit: "EUR" });
    expect(d.low).toBe("858.58");
    expect(d.high).toBe("1141.42");
    expect(d.byEstablishment[0]!.sampleSize).toBe(4);
    expect(d.revenue.warnings.some((w) => w.includes("4 jours de référence"))).toBe(true);
    expect(f.total).toMatchObject({ value: "1000.00", status: "forecast" });
    expect(f.totalLow).toBe("858.58");
  });

  it("jour de fermeture habituel : zéro et total calculé ; jamais si l'historique est troué, ouvert récemment ou réservé", () => {
    // Lundis fermés : 60 jours de ventes à 100 € sauf les lundis, autour du lundi 07/12/2026 − 364 = 08/12/2025.
    const history = Array.from({ length: 60 }, (_, k) =>
      new Date(Date.UTC(2025, 10, 10 + k)).toISOString().slice(0, 10),
    )
      .filter((d) => weekdayOf(d) !== 1)
      .map((d) => day(d, "100"));
    const run = (extra: Partial<Parameters<typeof computeRevenueForecast>[0]> = {}) =>
      computeRevenueForecast({
        period: { from: "2026-12-07", to: "2026-12-08" },
        establishmentIds: [E],
        history,
        reservations: [],
        closures: [],
        lastSyncAt: null,
        isDemo: false,
        now: NOW,
        ...extra,
      });
    const f = run();
    expect(f.days[0]).toMatchObject({ closed: true, revenue: { value: "0.00" } });
    expect(f.days[0]!.byEstablishment[0]!.closedByHabit).toBe(true);
    expect(f.days[0]!.revenue.warnings[0]).toContain("Aucune vente le lundi");
    expect(f.total.value).toBe("100.00");
    // Un lundi ouvert une seule fois est exceptionnel (C19-152) ; deux lundis récents : nouveau jour d'ouverture, inconnu.
    const opened = (...dates: string[]) => dates.map((date) => ({ establishmentId: E, date }));
    expect(run({ recent: opened("2026-11-30") }).total.value).toBe("100.00");
    expect(run({ recent: opened("2026-11-23", "2026-11-30") }).days[0]!.revenue.value).toBeNull();
    // Même chose l'an dernier : un autre lundi vendu ne vaut rien ici, le lundi de la même date si.
    expect(run({ history: [...history, day("2025-12-15", "900")] }).total.value).toBe("100.00");
    expect(run({ history: [...history, day("2025-12-08", "900")] }).total.value).toBe("1000.00");
    expect(
      run({ reservations: [{ establishmentId: E, date: "2026-12-07", covers: 4, bookings: 1 }] }).total.value,
    ).toBeNull();
    // Une semaine entière sans vente (import manquant) : on ne conclut pas.
    const hole = history.filter((h) => h.date < "2025-12-12" || h.date > "2025-12-18");
    expect(run({ history: hole }).days[0]!.revenue.value).toBeNull();
  });

  it("jour de fermeture changé depuis l'an dernier : zéro ; jamais pour une fermeture de saison ni un import troué (C19-154)", () => {
    const days = (from: number, closed: number[]) =>
      Array.from({ length: 60 }, (_, k) => new Date(from + k * 86_400_000).toISOString().slice(0, 10))
        .filter((d) => !closed.includes(weekdayOf(d)))
        .map((d) => day(d, "100"));
    // Prévision des 6 et 7 décembre 2026 (dimanche, lundi). L'an dernier : ouvert tous les jours.
    const lastYear = days(Date.UTC(2025, 9, 8), []);
    const history = days(Date.UTC(2025, 10, 10), []);
    const recent = days(Date.UTC(2026, 9, 7), [0]);
    const run = (extra: Partial<Parameters<typeof computeRevenueForecast>[0]> = {}) =>
      computeRevenueForecast({
        period: { from: "2026-12-06", to: "2026-12-07" },
        establishmentIds: [E],
        history,
        recent,
        recentLastYear: lastYear,
        reservations: [],
        closures: [],
        lastSyncAt: null,
        isDemo: false,
        now: NOW,
        ...extra,
      });
    const f = run();
    expect(f.days.map((d) => d.revenue.value)).toEqual(["0.00", "100.00"]);
    expect(f.days[0]!.byEstablishment[0]!.closedByHabit).toBe(true);
    expect(f.days[0]!.revenue.warnings[0]).toContain("Ouvert le dimanche l'an dernier");
    // Fermé le dimanche à cette date l'an dernier aussi (saison) : la prévision de l'an dernier reste.
    expect(run({ recentLastYear: days(Date.UTC(2025, 9, 8), [0]) }).total.value).toBe("200.00");
    // Une semaine récente sans vente, ou un couvert réservé : on ne conclut pas.
    const hole = recent.filter((r) => r.date < "2026-11-16" || r.date > "2026-11-22");
    expect(run({ recent: hole }).total.value).toBe("200.00");
    const booked = [{ establishmentId: E, date: "2026-12-06", covers: 4, bookings: 1 }];
    expect(run({ reservations: booked }).total.value).toBe("200.00");
  });

  it("sans historique : Donnée manquante, jamais zéro, total non calculé", () => {
    const f = computeRevenueForecast({
      period: { from: "2026-12-04", to: "2026-12-05" },
      establishmentIds: [E],
      history: [day("2025-11-14", "500")],
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    expect(f.days[0]!.revenue.value).toBe("500.00");
    expect(f.days[1]!.revenue).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(f.total).toMatchObject({ value: null, status: "missing" });
    expect(f.knownDays).toBe(1);
    expect(f.knownTotal).toBe("500.00");
  });

  it("les réservations servent de plancher au prix moyen par couvert", () => {
    // Moyenne 600 € pour 20 couverts (30 €/couvert) ; 30 couverts réservés → 900 €.
    const history = [day("2025-11-14", "500", 20), day("2025-11-21", "700", 20)];
    const f = computeRevenueForecast({
      period: { from: "2026-12-04", to: "2026-12-04" },
      establishmentIds: [E],
      history,
      reservations: [{ establishmentId: E, date: "2026-12-04", covers: 30, bookings: 6 }],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    const d = f.days[0]!;
    expect(d.revenue.value).toBe("900.00");
    expect(d.drivenByReservations).toBe(true);
    expect(d.low).toBe("900.00");
    expect(d.high).toBe("900.00");
    expect(d).toMatchObject({ reservedCovers: 30, bookings: 6 });
  });

  it("fermeture exceptionnelle : zéro prévu, signalé", () => {
    const f = computeRevenueForecast({
      period: { from: "2026-12-04", to: "2026-12-04" },
      establishmentIds: [E],
      history: [],
      reservations: [],
      closures: [{ establishmentId: E, date: "2026-12-04" }],
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    expect(f.days[0]).toMatchObject({ closed: true, low: "0.00", high: "0.00" });
    expect(f.days[0]!.revenue.value).toBe("0.00");
  });

  it("plusieurs établissements : un établissement sans historique rend le jour manquant", () => {
    const f = computeRevenueForecast({
      period: { from: "2026-12-04", to: "2026-12-04" },
      establishmentIds: [E, "est-2"],
      history: [day("2025-11-14", "500")],
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    expect(f.days[0]!.revenue.value).toBeNull();
  });

  it("horizon limité à 92 jours", () => {
    expect(() =>
      computeRevenueForecast({
        period: { from: "2026-01-01", to: "2026-12-31" },
        establishmentIds: [E],
        history: [],
        reservations: [],
        closures: [],
        lastSyncAt: null,
        isDemo: false,
      }),
    ).toThrow(FinancialInputError);
  });
});

describe("FIN-FORECAST-002 : seuil de rentabilité et point mort", () => {
  const charges = [
    { category: "food" as const, amountHt: "3000.00" },
    { category: "beverage" as const, amountHt: "1000.00" },
    { category: "bank_fees" as const, amountHt: "200.00" },
    { category: "rent" as const, amountHt: "2500.00" },
    { category: "payroll" as const, amountHt: "4000.00" },
  ];
  it("charges fixes ÷ taux de marge, point mort au rythme moyen", () => {
    // CA 14 000 ; variables 4 200 → taux 70 % ; fixes 6 500 → seuil 9 285,71 ; 30 jours → jour ⌈19,9⌉ = 20.
    const b = computeBreakEven({
      period: { from: "2026-11-01", to: "2026-11-30" },
      revenueHt: "14000.00",
      revenueStatus: "real_unvalidated",
      chargesByCategory: charges,
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    expect(b.fixedCharges.value).toBe("6500.00");
    expect(b.variableCharges.value).toBe("4200.00");
    expect(b.contributionMarginRate.value).toBe("70.00");
    expect(b.breakEvenRevenue).toMatchObject({ value: "9285.71", status: "estimated" });
    expect(b).toMatchObject({ reached: true, breakEvenDay: 20, breakEvenDate: "2026-11-20" });
    expect(b.safetyMargin.value).toBe("33.67");
  });
  it("sous le seuil : pas de point mort, marge de sécurité négative", () => {
    const b = computeBreakEven({
      period: { from: "2026-11-01", to: "2026-11-30" },
      revenueHt: "8000.00",
      revenueStatus: "real_unvalidated",
      chargesByCategory: charges,
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
    });
    expect(b).toMatchObject({ reached: false, breakEvenDay: null, breakEvenDate: null });
    expect(b.safetyMargin.value?.startsWith("-")).toBe(true);
  });
  it("sans CA : Donnée manquante ; coûts variables au-dessus du CA : seuil inatteignable", () => {
    const none = computeBreakEven({
      period: { from: "2026-11-01", to: "2026-11-30" },
      revenueHt: null,
      revenueStatus: "missing",
      chargesByCategory: charges,
      lastSyncAt: null,
      isDemo: false,
    });
    expect(none.breakEvenRevenue).toMatchObject({ value: null, status: "missing" });
    expect(none.fixedCharges.value).toBeNull();
    const bad = computeBreakEven({
      period: { from: "2026-11-01", to: "2026-11-30" },
      revenueHt: "4000.00",
      revenueStatus: "real_unvalidated",
      chargesByCategory: charges,
      lastSyncAt: null,
      isDemo: false,
    });
    expect(bad.breakEvenRevenue.value).toBeNull();
    expect(bad.breakEvenRevenue.warnings[0]).toMatch(/inatteignable|dépassent/);
  });
});

describe("FIN-015 : commissions des plateformes et redevances sont des charges variables", () => {
  it("seuil de rentabilité : 10 000 € de CA, 3 000 € de marchandises, 1 500 € de commissions et redevances, 4 000 € de fixes", () => {
    const b = computeBreakEven({
      period: { from: "2026-11-01", to: "2026-11-30" },
      revenueHt: "10000.00",
      revenueStatus: "real_unvalidated",
      lastSyncAt: null,
      isDemo: false,
      now: NOW,
      chargesByCategory: [
        { category: "food", amountHt: "3000.00" },
        { category: "platform_commissions", amountHt: "1000.00" },
        { category: "franchise_royalties", amountHt: "500.00" },
        { category: "rent", amountHt: "4000.00" },
      ],
    });
    expect(b.variableCharges.value).toBe("4500.00");
    expect(b.fixedCharges.value).toBe("4000.00");
    // 4 000 ÷ 55 % = 7 272,73 (et non 5 500 ÷ 70 % = 7 857,14 en les comptant comme fixes).
    expect(b.breakEvenRevenue.value).toBe("7272.73");
  });
});

describe("FIN-FORECAST-003 : simulateur « et si »", () => {
  const base: SimulationBase = {
    period: { from: "2026-11-01", to: "2026-11-30" },
    revenueHt: "10000.00",
    covers: 400,
    revenueStatus: "real_unvalidated",
    chargesByCategory: [
      { category: "food", amountHt: "3000.00" },
      { category: "payroll", amountHt: "3500.00" },
      { category: "rent", amountHt: "2000.00" },
    ],
    lastSyncAt: null,
    isDemo: false,
    now: NOW,
  };
  const line = (s: ReturnType<typeof simulate>, k: string) => s.lines.find((l) => l.key === k)!;

  it("sans levier : simulé = actuel", () => {
    const s = simulate(base, {});
    expect(s.neutral).toBe(true);
    expect(line(s, "result").simulated.value).toBe("1500.00");
    expect(line(s, "result").delta).toBe("0.00");
  });
  it("hausse de prix : CA en hausse, coût matière inchangé", () => {
    const s = simulate(base, { pricePct: "5" });
    expect(line(s, "revenue").simulated.value).toBe("10500.00");
    expect(line(s, "cogs").simulated.value).toBe("3000.00");
    expect(line(s, "result")).toMatchObject({ delta: "500.00" });
    expect(line(s, "result").simulated).toMatchObject({ status: "forecast" });
    expect(line(s, "food_cost").simulated.value).toBe("28.57");
  });
  it("couverts, food cost visé, masse salariale et loyer", () => {
    const s = simulate(base, { coversPct: "-10", foodCostPct: "28", payrollPct: "+2,5", fixedDeltaHt: "-200" });
    expect(line(s, "covers").simulated.value).toBe("360");
    expect(line(s, "revenue").simulated.value).toBe("9000.00");
    expect(line(s, "cogs").simulated.value).toBe("2520.00");
    expect(line(s, "payroll").simulated.value).toBe("3587.50");
    expect(line(s, "fixed").simulated.value).toBe("1800.00");
    expect(line(s, "result").simulated.value).toBe("1092.50");
  });
  it("leviers contrôlés ; sans CA de référence : Donnée manquante", () => {
    expect(() => parseLever("pricePct", "abc")).toThrow(FinancialInputError);
    expect(() => parseLever("foodCostPct", "120")).toThrow(/entre 0 et 100/);
    expect(parseLever("fixedDeltaHt", "1 500,50 €")?.toFixed()).toBe("1500.5");
    expect(parseLever("pricePct", "")).toBeNull();
    const s = simulate({ ...base, revenueHt: null, revenueStatus: "missing" }, { pricePct: "5" });
    expect(line(s, "result").simulated).toMatchObject({ value: null, status: "missing" });
  });
});
