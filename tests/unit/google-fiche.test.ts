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
import { fetchInsights, fetchSearchKeywords, insightsEnd, locationId } from "@/lib/google/insights";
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

describe("retard de Google (tour 6)", () => {
  const reply = (status: number, body: unknown) => ({
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });
  const DAY = 86_400_000;
  /** 10 vues par jour jusqu'à `last` ; les jours suivants sont renvoyés sans valeur, comme le fait Google. */
  const google =
    (last: string, opts: { keywords?: (month: number) => boolean; info?: boolean } = {}): GoogleFetcher =>
    async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith(":fetchMultiDailyMetricsTimeSeries")) {
        const p = (k: string) => Number(u.searchParams.get(`daily_range.${k}`));
        const from = Date.UTC(p("start_date.year"), p("start_date.month") - 1, p("start_date.day"));
        const to = Date.UTC(p("end_date.year"), p("end_date.month") - 1, p("end_date.day"));
        const datedValues = [];
        for (let t = from; t <= to; t += DAY) {
          const d = new Date(t);
          const date = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
          datedValues.push(d.toISOString().slice(0, 10) <= last ? { date, value: "10" } : { date });
        }
        return reply(200, {
          multiDailyMetricTimeSeries: [
            {
              dailyMetricTimeSeries: [{ dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS", timeSeries: { datedValues } }],
            },
          ],
        });
      }
      if (u.pathname.includes("/searchkeywords/")) {
        const month = Number(u.searchParams.get("monthly_range.start_month.month"));
        return reply(200, {
          searchKeywordsCounts:
            (opts.keywords?.(month) ?? true)
              ? [{ searchKeyword: `mois ${month}`, insightsValue: { value: "40" } }]
              : [],
        });
      }
      return opts.info === false ? reply(503, {}) : reply(200, { title: "Le Patio" });
    };
  const read = (today: string, f: GoogleFetcher, prev?: Awaited<ReturnType<typeof fetchInsights>>) =>
    fetchInsights("tok", "accounts/1/locations/10", today, new Date(`${today}T08:00:00Z`), f, prev ?? null);

  it("fréquentation stable : les jours pas encore comptés ne font pas une fausse baisse", async () => {
    const r = await read("2026-12-08", google("2026-12-04"));
    expect(r.through).toBe("2026-12-04");
    expect([r.last28.views, r.prev28.views]).toEqual([280, 280]);
    expect(insightsEnd(r)).toBe("2026-12-04");
    expect(insightsEnd({ fetchedAt: "2026-12-08T08:00:00Z" })).toBe("2026-12-07"); // relevé d'avant ce lot
  });
  it("fiche sans vue depuis plus d'une semaine : la baisse est réelle et reste visible", async () => {
    const r = await read("2026-12-08", google("2026-11-25"));
    expect(r.through).toBe("2026-12-07");
    expect([r.last28.views, r.prev28.views]).toEqual([160, 280]);
  });
  it("tout début de mois : pas de mois en cours à zéro, recherches du dernier mois publié", async () => {
    const r = await read("2027-01-02", google("2026-12-30", { keywords: (m) => m !== 12 }));
    expect(r.months.at(-1)!.month).toBe("2026-12");
    expect(r.keywordsMonth).toBe("2026-11");
    expect(r.keywords[0]!.keyword).toBe("mois 11");
  });
  it("lecture de la fiche coupée : la fiche déjà lue est gardée", async () => {
    const first = await read("2026-12-08", google("2026-12-06"));
    const r = await read("2026-12-09", google("2026-12-07", { info: false }), first);
    expect(r.info?.title).toBe("Le Patio");
    expect((await read("2026-12-09", google("2026-12-07", { info: false }))).info).toBeNull();
  });
  it("recherches : une coupure garde le mois déjà lu, un mois lu trop tôt est redemandé", async () => {
    const early = await read("2026-12-08", google("2026-12-06", { keywords: (m) => m !== 11 }));
    expect(early.keywordHistory!.at(-1)).toEqual({ month: "2026-11", keywords: [] });
    // Un mois plus tard, novembre n'est plus le dernier mois : il est quand même relu, il était vide.
    const later = await read("2027-01-10", google("2027-01-08"), early);
    expect(later.keywordHistory!.find((m) => m.month === "2026-11")!.keywords[0]!.keyword).toBe("mois 11");
    const ok = google("2027-01-09");
    const cut: GoogleFetcher = async (url, init) => (url.includes("/searchkeywords/") ? reply(503, {}) : ok(url, init));
    const r = await read("2027-01-11", cut, later);
    expect(r.keywordsMonth).toBe("2026-12");
    expect(r.keywords[0]!.keyword).toBe("mois 12");
  });
  it("liens de la fiche : gardés après une coupure, retirés après une vraie lecture", async () => {
    const base = google("2026-12-06");
    const links =
      (status: number, uri: string | null): GoogleFetcher =>
      async (url, init) =>
        url.endsWith("/attributes")
          ? reply(status, { attributes: uri ? [{ uriValues: [{ uri }] }] : [] })
          : url.includes("/placeActionLinks")
            ? reply(403, {}) // API pas ouverte : refus durable, ne fige rien
            : base(url, init);
    const first = await read("2026-12-08", links(200, "https://exemple.fr/resto"));
    expect(first.info!.links).toEqual(["https://exemple.fr/resto"]);
    expect((await read("2026-12-09", links(503, null), first)).info!.links).toEqual(["https://exemple.fr/resto"]);
    expect((await read("2026-12-09", links(200, null), first)).info!.links).toEqual([]);
  });
  it("horaires exceptionnels : seulement ceux à venir comptent", async () => {
    const base = google("2026-12-06");
    const closed =
      (year: number, month: number, day: number): GoogleFetcher =>
      (url, init) =>
        url.includes("readMask=")
          ? Promise.resolve(
              reply(200, {
                title: "Le Patio",
                specialHours: { specialHourPeriods: [{ startDate: { year, month, day }, closed: true }] },
              }),
            )
          : base(url, init);
    expect((await read("2026-12-08", closed(2026, 5, 1))).info!.hasSpecialHours).toBe(false);
    expect((await read("2026-12-08", closed(2026, 12, 8))).info!.hasSpecialHours).toBe(true);
    expect((await read("2026-12-08", closed(2026, 12, 8))).info!.specialDays).toEqual([
      { date: "2026-12-08", closed: true, open: "", close: "" },
    ]);
  });
});

describe("recherches au-delà de la première page (C04-416, C04-418)", () => {
  const reply = (body: unknown) => ({
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });
  const LOC = "accounts/1/locations/10";
  it("la recherche la plus fréquente est trouvée même sur la dernière page", async () => {
    const seen: (string | null)[] = [];
    const f: GoogleFetcher = async (url) => {
      const page = new URL(url).searchParams.get("pageToken");
      seen.push(page);
      return page === "p3"
        ? reply({ searchKeywordsCounts: [{ searchKeyword: "restaurant paris", insightsValue: { value: "900" } }] })
        : reply({
            searchKeywordsCounts: [{ searchKeyword: `rare ${page ?? "p1"}`, insightsValue: { threshold: "15" } }],
            nextPageToken: page ? "p3" : "p2",
          });
    };
    const k = await fetchSearchKeywords("tok", LOC, "2026-11", f);
    expect(k[0]).toEqual({ keyword: "restaurant paris", count: 900, below: null });
    expect(k).toHaveLength(3);
    expect(seen).toEqual([null, "p2", "p3"]);
  });
  it("un jeton qui se répète n'enchaîne pas les appels sans fin", async () => {
    let n = 0;
    await fetchSearchKeywords("tok", LOC, "2026-11", async () => {
      n++;
      return reply({ nextPageToken: "meme" });
    });
    expect(n).toBe(2);
  });
  it("aucun jour ni aucune recherche rendus : les derniers chiffres restent, avec leur date", async () => {
    const plein: GoogleFetcher = async (url) =>
      url.includes(":fetchMulti")
        ? reply({
            multiDailyMetricTimeSeries: [
              {
                dailyMetricTimeSeries: [
                  {
                    dailyMetric: "CALL_CLICKS",
                    timeSeries: { datedValues: [{ date: { year: 2026, month: 12, day: 6 }, value: "12" }] },
                  },
                ],
              },
            ],
          })
        : url.includes("/searchkeywords/")
          ? reply({ searchKeywordsCounts: [{ searchKeyword: "bistrot", insightsValue: { value: "40" } }] })
          : reply({ title: "Le Patio" });
    const avant = await fetchInsights("tok", LOC, "2026-12-08", new Date("2026-12-08T08:00:00Z"), plein);
    expect(avant.last28.calls).toBe(12);
    const vide: GoogleFetcher = async (url) =>
      reply(url.includes(":fetchMulti") || url.includes("/searchkeywords/") ? {} : { title: "Le Patio" });
    const r = await fetchInsights("tok", LOC, "2026-12-09", new Date("2026-12-09T08:00:00Z"), vide, avant);
    expect(r.last28.calls).toBe(12);
    expect(r.through).toBe("2026-12-06");
    expect(r.keywords.map((k) => k.keyword)).toEqual(["bistrot"]);
    // Fiche neuve, jamais rien compté : de vrais zéros.
    const neuve = await fetchInsights("tok", LOC, "2026-12-09", new Date("2026-12-09T08:00:00Z"), vide);
    expect(neuve.last28.calls).toBe(0);
    expect(neuve.keywords).toEqual([]);
  });
});
