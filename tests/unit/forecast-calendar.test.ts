import { describe, expect, it } from "vitest";
import {
  dayContext,
  dayKind,
  dayKindOn,
  easterSunday,
  publicHolidayOn,
  publicHolidays,
  schoolHolidayOn,
  schoolZoneOf,
  setPublishedSchoolHolidays,
  SCHOOL_HOLIDAYS,
} from "@/lib/forecast/calendar";
import { adjustForecast, measureEffects } from "@/lib/forecast/adjust";
import { computeRevenueForecast, type DailyActual } from "@/lib/finance";

const plus = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe("calendrier des prévisions", () => {
  it("Pâques et les 11 jours fériés de métropole", () => {
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    const h = publicHolidays(2026);
    expect(h).toHaveLength(11);
    expect(h.map((x) => x.date)).toEqual(
      expect.arrayContaining(["2026-04-06", "2026-05-14", "2026-05-25", "2026-07-14", "2026-12-25"]),
    );
    expect(publicHolidayOn("2026-05-14")).toBe("Ascension");
    expect(publicHolidayOn("2026-05-15")).toBeNull();
  });

  it("zone scolaire d'après le code postal", () => {
    expect(schoolZoneOf("75008")).toBe("C");
    expect(schoolZoneOf("69002")).toBe("A");
    expect(schoolZoneOf("59000")).toBe("B");
    expect(schoolZoneOf("20000")).toBeNull();
    expect(schoolZoneOf("97400")).toBeNull();
    expect(schoolZoneOf("")).toBeNull();
    expect(schoolZoneOf(null)).toBeNull();
  });

  it("vacances scolaires par zone, bornes incluses, inconnues hors de la table", () => {
    expect(schoolHolidayOn("2026-02-21", "C")).toBe("Vacances d'hiver");
    expect(schoolHolidayOn("2026-03-08", "C")).toBe("Vacances d'hiver");
    expect(schoolHolidayOn("2026-03-09", "C")).toBeNull();
    expect(schoolHolidayOn("2026-02-21", "A")).toBe("Vacances d'hiver");
    expect(schoolHolidayOn("2026-03-02", "A")).toBeNull();
    expect(schoolHolidayOn("2026-12-24", "B")).toBe("Vacances de Noël");
    expect(schoolHolidayOn("2030-01-01", "C")).toBeUndefined();
    // Chaque période : début ≤ fin, au moins une zone, pas de chevauchement dans une même zone.
    for (const z of ["A", "B", "C"] as const) {
      const ps = SCHOOL_HOLIDAYS.filter((p) => p.zones.includes(z)).sort((a, b) => a.from.localeCompare(b.from));
      for (let i = 0; i < ps.length; i++) {
        expect(ps[i]!.from <= ps[i]!.to).toBe(true);
        if (i) expect(ps[i - 1]!.to < ps[i]!.from).toBe(true);
      }
    }
  });

  it("C10-095 : type d'un jour gardé, égal au calcul, et refait quand le calendrier officiel arrive", () => {
    for (const z of ["A", "B", "C", null] as const)
      for (let i = 0; i < 800; i++) {
        const d = plus("2025-01-01", i);
        const k = dayKind(dayContext(d, z, [], "e"));
        expect([d, dayKindOn(d, z), dayKindOn(d, z)]).toEqual([d, k, k]);
      }
    expect(dayKindOn("2031-02-20", "C")).toBe("inconnu");
    const vac = { zone: "C", label: "Vacances d'hiver", from: "2031-02-15", to: "2031-03-02" } as const;
    setPublishedSchoolHolidays([{ ...vac, schoolYear: "2030-2031", endEstimated: false }]);
    expect(dayKindOn("2031-02-20", "C")).toBe("vacances");
    setPublishedSchoolHolidays([]);
    expect(dayKindOn("2031-02-20", "C")).toBe("inconnu");
  });

  it("type de jour : férié prime sur vacances ; zone inconnue = inconnu", () => {
    expect(dayKind(dayContext("2026-12-25", "C", [], "e"))).toBe("ferie");
    expect(dayKind(dayContext("2026-12-23", "C", [], "e"))).toBe("vacances");
    expect(dayKind(dayContext("2026-12-08", "C", [], "e"))).toBe("normal");
    expect(dayKind(dayContext("2026-12-08", null, [], "e"))).toBe("inconnu");
    const ev = [
      { establishmentId: "autre", label: "Ailleurs", from: "2026-12-08", to: "2026-12-08", impactPct: "10" },
      { establishmentId: null, label: "Partout", from: "2026-12-01", to: "2026-12-31", impactPct: null },
    ];
    expect(dayContext("2026-12-08", "C", ev, "e").events.map((x) => x.label)).toEqual(["Partout"]);
  });
});

describe("prévision corrigée du calendrier (FIN-FORECAST-005)", () => {
  /** Historique : 1 000 € HT tous les jours ordinaires, 1 500 € les jours de vacances (zone C), 600 € les fériés. */
  function history(from: string, to: string): DailyActual[] {
    const out: DailyActual[] = [];
    for (let d = from; d <= to; d = plus(d, 1)) {
      const k = dayKind(dayContext(d, "C", [], "e1"));
      out.push({
        establishmentId: "e1",
        date: d,
        amountHt: k === "ferie" ? "600" : k === "vacances" ? "1500" : "1000",
        covers: 40,
        status: "real_unvalidated",
      });
    }
    return out;
  }

  it("mesure les effets sur l'historique (vacances +50 %, fériés -40 %)", () => {
    const e = measureEffects("e1", "C", history("2025-01-01", "2025-12-31"));
    expect(e.vacances.factor).toBe("1.5000");
    expect(e.ferie.factor).toBe("0.6000");
    expect(e.ferie.samples).toBeGreaterThanOrEqual(2);
    const none = measureEffects("e1", "C", history("2025-11-01", "2025-11-30"));
    expect(none.vacances.factor).toBeNull();
  });

  it("corrige un jour de vacances prévu sur des références de classe, un férié, et un événement chiffré", () => {
    const hist = history("2025-01-01", "2025-12-31");
    // Lundi 21/12/2026 (vacances de Noël) ; références autour du 22/12/2025, mélange classe et vacances.
    const period = { from: "2026-12-14", to: "2026-12-25" };
    const base = computeRevenueForecast({
      period,
      establishmentIds: ["e1"],
      history: hist,
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-01T00:00:00Z",
    });
    const adj = adjustForecast({
      forecast: base,
      history: hist,
      zones: { e1: "C" },
      events: [
        { establishmentId: null, label: "Marché de Noël", from: "2026-12-15", to: "2026-12-15", impactPct: "20" },
      ],
    });
    const day = (d: string) => adj.days.find((x) => x.date === d)!;
    // Lundi 14/12/2026 : jour de classe ; références de classe et de vacances mélangées → la correction ramène à 1 000.
    expect(day("2026-12-14").revenue.value).toBe("1000.00");
    // Mardi 15/12 : classe + marché de Noël +20 %.
    expect(day("2026-12-15").revenue.value).toBe("1200.00");
    expect(day("2026-12-15").labels).toContain("Marché de Noël");
    // Lundi 21/12 : vacances → 1 500.
    expect(day("2026-12-21").revenue.value).toBe("1500.00");
    expect(day("2026-12-21").labels).toContain("Vacances de Noël");
    // Vendredi 25/12 : férié → 600.
    expect(day("2026-12-25").revenue.value).toBe("600.00");
    expect(day("2026-12-25").revenue.status).toBe("forecast");
    expect(adj.total.value).not.toBeNull();
  });

  it("couverts déjà réservés : un plancher, jamais multiplié par l'effet du jour ou de l'événement", () => {
    const hist = history("2025-01-01", "2025-12-31");
    const period = { from: "2026-12-15", to: "2026-12-15" };
    const forecast = (covers: number) =>
      computeRevenueForecast({
        period,
        establishmentIds: ["e1"],
        history: hist,
        reservations: [{ establishmentId: "e1", date: "2026-12-15", covers, bookings: 10 }],
        closures: [],
        lastSyncAt: null,
        isDemo: false,
      });
    const events = [{ establishmentId: null, label: "Salon", from: "2026-12-15", to: "2026-12-15", impactPct: "50" }];
    // Jour ordinaire corrigé à 1 000 €, salon +50 % : 1 500 €. 100 couverts réservés valent davantage à eux seuls.
    const reserved = Number(forecast(100).days[0]!.byEstablishment[0]!.reservedRevenueHt);
    expect(reserved).toBeGreaterThan(2500);
    const busy = adjustForecast({ forecast: forecast(100), history: hist, zones: { e1: "C" }, events }).days[0]!;
    expect(Number(busy.revenue.value)).toBe(reserved);
    expect(busy.drivenByReservations).toBe(true);
    const quiet = adjustForecast({ forecast: forecast(10), history: hist, zones: { e1: "C" }, events }).days[0]!;
    expect(quiet.revenue.value).toBe("1500.00");
  });

  it("zone inconnue : aucune correction, avertissement ; aucun historique : Donnée manquante", () => {
    const hist = history("2025-01-01", "2025-12-31");
    const period = { from: "2026-12-21", to: "2026-12-21" };
    const base = computeRevenueForecast({
      period,
      establishmentIds: ["e1"],
      history: hist,
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
    });
    const adj = adjustForecast({ forecast: base, history: hist, zones: { e1: null }, events: [] });
    expect(adj.days[0]!.revenue.value).toBe(base.days[0]!.revenue.value);
    expect(adj.days[0]!.revenue.warnings.join(" ")).toMatch(/Zone scolaire inconnue/);
    const empty = computeRevenueForecast({
      period,
      establishmentIds: ["e1"],
      history: [],
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: false,
    });
    const adj2 = adjustForecast({ forecast: empty, history: [], zones: { e1: "C" }, events: [] });
    expect(adj2.days[0]!.revenue).toMatchObject({ value: null, status: "missing" });
    expect(adj2.total.value).toBeNull();
  });
});

describe("dates importantes et vacances jusqu'en 2028", () => {
  it("fêtes calculées pour toute année, fête des mères décalée si Pentecôte", async () => {
    const { notableDatesOn, notableDates, schoolHolidayOn } = await import("@/lib/forecast/calendar");
    const y2026 = Object.fromEntries(notableDates(2026).map((n) => [n.label, n.date]));
    expect(y2026).toMatchObject({
      "Fête des mères": "2026-05-31",
      "Fête des pères": "2026-06-21",
      "Beaujolais nouveau": "2026-11-19",
      "Passage à l'heure d'été": "2026-03-29",
      "Saint-Valentin": "2026-02-14",
    });
    expect(notableDatesOn("2004-06-06")).toContain("Fête des mères"); // 30 mai 2004 = Pentecôte
    expect(notableDatesOn("2030-12-31")).toEqual(["Réveillon du Nouvel An"]);
    expect(schoolHolidayOn("2028-02-14", "C")).toBe("Vacances d'hiver");
    expect(schoolHolidayOn("2028-02-14", "A")).toBeNull();
    expect(schoolHolidayOn("2029-02-14", "C")).toBeUndefined(); // calendrier pas encore publié
  });
});
