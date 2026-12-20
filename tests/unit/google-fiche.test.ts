/** Ma fiche Google (v0.293) : avis du mois face au mois dernier, compteur vers la note suivante, instantané Performance (faux Google). */
import { describe, expect, it } from "vitest";
import {
  ficheCompleteness,
  monthCompare,
  nextRating,
  ratingCounter,
  shownRating,
  starSplit,
  trendPct,
} from "@/lib/reputation/fiche";
import { fetchInsights, locationId } from "@/lib/google/insights";
import type { GoogleFetcher } from "@/lib/google/business";

describe("avis du mois", () => {
  it("compte le mois en cours, le mois dernier entier et le mois dernier jusqu'au même jour", () => {
    const days = [
      "2026-12-01",
      "2026-12-05",
      "2026-12-08",
      "2026-12-09",
      "2026-11-02",
      "2026-11-08",
      "2026-11-20",
      "2026-10-31",
    ];
    expect(monthCompare(days, "2026-12-08")).toEqual({
      month: "2026-12",
      current: 3,
      previous: 3,
      previousSameDay: 2,
      ratio: 1,
      ahead: 1,
    });
  });
  it("31 mars : le mois dernier (février) s'arrête à son dernier jour", () => {
    expect(monthCompare(["2026-02-28", "2026-03-31"], "2026-03-31")).toMatchObject({
      previous: 1,
      previousSameDay: 1,
      current: 1,
      ahead: 0,
    });
  });
  it("aucun avis le mois dernier : pas de ratio (jamais une division par zéro)", () => {
    expect(monthCompare(["2026-12-02"], "2026-12-08").ratio).toBeNull();
  });
});

describe("compteur vers la note suivante", () => {
  it("arrondit comme Google et calcule le nombre de 5 ★ nécessaires", () => {
    expect(shownRating(4.449)).toBe(4.4);
    expect(shownRating(4.45)).toBe(4.5);
    // 4,3 sur 120 avis (somme 516) : passer à 4,4 affiché demande ≥ 4,35 → (4,35×120 − 516) ÷ 0,65 = 9,2 → 10.
    expect(nextRating(4.3, 120)).toEqual({ shown: 4.3, next: 4.4, needed: 10 });
    const s = 516 + 50,
      n = 130; // 10 avis 5 ★ de plus
    expect(shownRating(s / n)).toBe(4.4);
    expect(shownRating((s - 5) / (n - 1))).toBe(4.3);
  });
  it("5,0 ou aucun avis : pas de compteur", () => {
    expect(nextRating(5, 30)).toBeNull();
    expect(nextRating(4.96, 30)).toBeNull();
    expect(nextRating(0, 0)).toBeNull();
  });
  it("baisse avec des 5 ★ ce mois-ci, remonte avec un avis faible", () => {
    // Début du mois : 100 avis, somme 430 (4,3). Ce mois : trois 5 ★.
    const up = ratingCounter(445 / 103, 103, [5, 5, 5], 3)!;
    expect(up.atMonthStart).toBe(nextRating(4.3, 100)!.needed);
    expect(up.change).toBeLessThan(0);
    // Ce mois : un 1 ★.
    const down = ratingCounter(431 / 101, 101, [1], 0)!;
    expect(down.change).toBeGreaterThan(0);
    expect(down.monthsAtPace).toBeNull();
    expect(up.monthsAtPace).toBe(Math.max(1, Math.round(up.needed / 3)));
  });
});

describe("répartition, évolution, fiche complète", () => {
  it("répartition des étoiles", () => {
    expect(starSplit([5, 5, 4, 1])).toEqual([
      { stars: 5, count: 2, pct: 50 },
      { stars: 4, count: 1, pct: 25 },
      { stars: 3, count: 0, pct: 0 },
      { stars: 2, count: 0, pct: 0 },
      { stars: 1, count: 1, pct: 25 },
    ]);
  });
  it("évolution sans période d'avant = null", () => {
    expect(trendPct(120, 100)).toBe(20);
    expect(trendPct(5, 0)).toBeNull();
  });
  it("fiche complète : rien de connu = null, jamais 0 %", () => {
    expect(ficheCompleteness([]).pct).toBeNull();
    expect(
      ficheCompleteness([
        { done: true, label: "a" },
        { done: false, label: "b" },
      ]).pct,
    ).toBe(50);
  });
});

describe("instantané Performance (faux Google)", () => {
  const res = (body: unknown) => ({
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });
  const seen: string[] = [];
  const fake: GoogleFetcher = async (url) => {
    const u = new URL(url);
    seen.push(`${u.host}${u.pathname}`);
    if (u.pathname.endsWith(":fetchMultiDailyMetricsTimeSeries")) {
      const series = (metric: string, v: number) => ({
        dailyMetric: metric,
        timeSeries: {
          datedValues: [
            { date: { year: 2026, month: 12, day: 7 }, value: String(v) },
            { date: { year: 2026, month: 11, day: 1 }, value: String(v * 2) },
            { date: { year: 2026, month: 10, day: 20 } },
          ],
        },
      });
      return res({
        multiDailyMetricTimeSeries: [
          {
            dailyMetricTimeSeries: [
              series("BUSINESS_IMPRESSIONS_MOBILE_MAPS", 10),
              series("BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", 4),
              series("CALL_CLICKS", 2),
              series("BUSINESS_DIRECTION_REQUESTS", 3),
            ],
          },
        ],
      });
    }
    if (u.pathname.includes("/searchkeywords/"))
      return res({
        searchKeywordsCounts: [
          { searchKeyword: "brasserie lyon", insightsValue: { value: "40" } },
          { searchKeyword: "soleil d'or", insightsValue: { threshold: "15" } },
        ],
      });
    return res({
      title: "Le Patio",
      phoneNumbers: { primaryPhone: "04 78 00 00 00" },
      categories: { primaryCategory: { displayName: "Restaurant" } },
      regularHours: {
        periods: ["MONDAY", "TUESDAY"].map((d) => ({
          openDay: d,
          closeDay: d,
          openTime: { hours: 12 },
          closeTime: { hours: 22, minutes: 30 },
        })),
      },
    });
  };
  it("additionne Maps, recherche et interactions ; 28 jours et mois", async () => {
    const r = await fetchInsights(
      "tok",
      "accounts/1/locations/10",
      "2026-12-08",
      new Date("2026-12-08T08:00:00Z"),
      fake,
    );
    expect(seen.every((s) => !s.includes("accounts/"))).toBe(true);
    expect(r.last28).toMatchObject({ maps: 10, search: 4, views: 14, calls: 2, directions: 3, interactions: 5 });
    expect(r.prev28).toMatchObject({ maps: 20, search: 8 });
    expect(r.months.map((m) => m.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(r.months.find((m) => m.month === "2026-11")).toMatchObject({ maps: 20, search: 8 });
    expect(r.keywords).toEqual([
      { keyword: "brasserie lyon", count: 40, below: null },
      { keyword: "soleil d'or", count: null, below: 15 },
    ]);
    expect(r.keywordsMonth).toBe("2026-11");
    expect(r.info).toMatchObject({
      title: "Le Patio",
      phone: "04 78 00 00 00",
      categories: ["Restaurant"],
      hours: "lun., mar., 12 h – 22 h 30",
      website: null,
    });
  });
  it("relève 6 mois de recherches, reprend les mois déjà lus et relit toujours le dernier (v0.677)", async () => {
    const first = await fetchInsights(
      "tok",
      "accounts/1/locations/10",
      "2026-12-08",
      new Date("2026-12-08T08:00:00Z"),
      fake,
    );
    expect(first.keywordHistory?.map((m) => m.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    const before = seen.filter((s) => s.includes("/searchkeywords/")).length;
    await fetchInsights("tok", "accounts/1/locations/10", "2026-12-09", new Date("2026-12-09T08:00:00Z"), fake, first);
    expect(seen.filter((s) => s.includes("/searchkeywords/")).length - before).toBe(1);
  });
  it("refuse un nom d'établissement invalide", () => {
    expect(() => locationId("../../x")).toThrow();
  });
});
