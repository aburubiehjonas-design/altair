import { describe, expect, it } from "vitest";
import {
  addDays,
  comparisonPeriod,
  computeRevenueForecast,
  recentSales,
  recentWindow,
  weekdayOf,
  wholeMonths,
  type DailyActual,
} from "@/lib/finance";
import { previousPeriod, sameYearsBack } from "@/lib/reports/period";
import { comparaisons, lirePeriode } from "@/lib/ialtair/periode";

const P = (from: string, to: string) => ({ from, to });

describe("période précédente de plusieurs mois entiers (C19-265)", () => {
  it("un trimestre se compare au trimestre d'avant, jamais au 31 décembre en plus", () => {
    const cases = [
      [P("2026-04-01", "2026-06-30"), P("2026-01-01", "2026-03-31")],
      [P("2026-01-01", "2026-03-31"), P("2025-10-01", "2025-12-31")],
      [P("2025-01-01", "2025-12-31"), P("2024-01-01", "2024-12-31")],
      [P("2026-03-01", "2026-04-30"), P("2026-01-01", "2026-02-28")],
      [P("2026-03-01", "2026-03-31"), P("2026-02-01", "2026-02-28")],
    ] as const;
    for (const [p, before] of cases) {
      expect(comparisonPeriod(p, "previous")).toEqual(before);
      expect(previousPeriod(p)).toEqual(before);
    }
  });
  it("sur des mois incomplets, la même durée juste avant, comme avant", () => {
    const p = P("2026-04-01", "2026-06-29");
    expect(wholeMonths(p)).toBe(0);
    expect(comparisonPeriod(p, "previous")).toEqual(P("2026-01-01", "2026-03-31"));
    expect(previousPeriod(P("2026-04-02", "2026-06-30"))).toEqual(P("2026-01-02", "2026-04-01"));
  });
  it("pages et IA.LTAIR donnent les mêmes dates", () => {
    const q = lirePeriode("deuxieme trimestre 2026", "2026-12-26")!;
    expect(q.period).toEqual(P("2026-04-01", "2026-06-30"));
    expect(comparaisons(q).avant).toEqual(previousPeriod(q.period));
  });
  it("janvier et février gardent le 29 février de l'année bissextile", () => {
    const p = P("2026-01-01", "2026-02-28");
    expect(sameYearsBack(p, 2)).toEqual(P("2024-01-01", "2024-02-29"));
    expect(sameYearsBack(P("2029-01-01", "2029-02-28"), 1)).toEqual(
      comparisonPeriod(P("2029-01-01", "2029-02-28"), "same_date"),
    );
  });
});

describe("jour de fermeture changé, prévu longtemps à l'avance (C19-266)", () => {
  const E = "est-1";
  const sales = (from: string, to: string, closed: number[]): DailyActual[] => {
    const out: DailyActual[] = [];
    for (let d = from; d <= to; d = addDays(d, 1))
      if (!closed.includes(weekdayOf(d)))
        out.push({ establishmentId: E, date: d, amountHt: "100", covers: null, status: "real_unvalidated" });
    return out;
  };
  // Ouvert tous les jours l'an dernier, fermé le lundi depuis septembre 2026. Dernière vente reçue : 1er décembre.
  const all = [...sales("2025-06-01", "2026-08-31", []), ...sales("2026-09-01", "2026-12-01", [1])];
  const between = (from: string, to: string) => all.filter((x) => x.date >= from && x.date <= to);
  const forecast = (from: string, to: string) => {
    const w = recentWindow(from);
    return computeRevenueForecast({
      period: { from, to },
      establishmentIds: [E],
      history: all.filter((x) => x.date < "2026-06-01"),
      recent: recentSales(between(w.from, w.to)),
      recentLastYear: between(addDays(w.from, -364), addDays(w.to, -364)),
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
    });
  };
  it.each([["2026-12-07"], ["2026-12-28"], ["2027-01-04"], ["2027-02-22"]])(
    "le lundi %s est prévu fermé, le mardi garde sa prévision",
    (monday) => {
      expect(forecast(monday, addDays(monday, 1)).days.map((d) => d.revenue.value)).toEqual(["0.00", "100.00"]);
    },
  );
  it("chaque restaurant est lu depuis sa propre dernière vente, sur 60 jours", () => {
    const row = (establishmentId: string, date: string) => ({ establishmentId, date });
    const rows = [
      row("a", "2026-12-01"),
      row("a", "2026-10-03"),
      row("a", "2026-10-02"),
      row("b", "2026-10-01"),
      row("b", "2026-08-03"),
      row("b", "2026-08-02"),
    ];
    expect(recentSales(rows).map((r) => r.date)).toEqual(["2026-12-01", "2026-10-03", "2026-10-01", "2026-08-03"]);
    expect(recentSales([])).toEqual([]);
  });
});
