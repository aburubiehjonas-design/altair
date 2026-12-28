import { describe, expect, it } from "vitest";
import {
  GoogleError,
  listAccounts,
  listReviews,
  mapReview,
  updateReply,
  type GoogleFetcher,
} from "@/lib/google/business";
import { fetchDailyMetrics, fetchFicheInfo, fetchSearchKeywords } from "@/lib/google/insights";
import { fromGoogleSpecialHours, readAttributes } from "@/lib/google/fiche-edit";
import { listBookingLinks } from "@/lib/google/place-actions";

/** Tour 98 : une réponse anormale de Google n'arrête ni la lecture des avis, ni la page « Ma fiche ». Faux Google. */
const LOC = "accounts/1/locations/10";
const google =
  (body: unknown): GoogleFetcher =>
  async () => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const review = (id: string, more: object = {}) => ({
  reviewId: id,
  name: `${LOC}/reviews/${id}`,
  starRating: "FIVE",
  comment: "Très bon",
  createTime: "2026-12-01T10:00:00Z",
  updateTime: "2026-12-01T10:00:00Z",
  ...more,
});

describe("C21-257 : avis illisibles", () => {
  it("caractère nul retiré, case vide ignorée : tous les autres avis sont lus", async () => {
    const r = await listReviews(
      "t",
      LOC,
      {},
      google({ reviews: [review("a", { comment: "Bon\u0000 !" }), null, review("b")] }),
    );
    expect(r.items.map((o) => mapReview(o)?.text)).toEqual(["Bon !", "Très bon"]);
  });
  it("date impossible : avis ignoré, ou réponse datée de l'avis", () => {
    expect(mapReview(review("a", { createTime: "0001-01-01T00:00:00Z" }))).toBeNull();
    const late = { comment: "Merci", updateTime: "+012026-01-01T00:00:00Z" };
    expect(mapReview(review("a", { reviewReply: late }))!.reply!.at.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });
  it("note moyenne et total impossibles : jamais gardés", async () => {
    const read = async (o: object) => (await listReviews("t", LOC, {}, google(o))).rating;
    expect(await read({ averageRating: 4.3, totalReviewCount: 12 })).toEqual({ average: 4.3, total: 12 });
    expect(await read({ averageRating: 4.3, totalReviewCount: -1 })).toBeNull();
    expect(await read({ averageRating: 43, totalReviewCount: 12 })).toBeNull();
  });
  it("réponse sans contenu lisible : erreur dite, à réessayer", async () => {
    for (const body of [null, [], "ok"]) {
      const e = await updateReply("t", `${LOC}/reviews/a`, "Merci", google(body)).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(GoogleError);
      expect((e as GoogleError).retryable).toBe(true);
    }
    expect(await listAccounts("t", google({ accounts: [null, { name: "accounts/1" }] }))).toHaveLength(1);
  });
});

describe("C21-258 : chiffres et fiche", () => {
  it("chiffre négatif ou à virgule : compté zéro, jamais une page en erreur", async () => {
    const values = ["4", -5.5, -1, 1e21].map((value, i) => ({ date: { year: 2026, month: 12, day: i + 1 }, value }));
    const body = {
      multiDailyMetricTimeSeries: [
        { dailyMetricTimeSeries: [{ dailyMetric: "CALL_CLICKS", timeSeries: { datedValues: values } }] },
      ],
    };
    const got = await fetchDailyMetrics("t", LOC, "2026-12-01", "2026-12-04", google(body));
    expect(got.map((d) => d.value)).toEqual([4, 0, 0, 0]);
  });
  it("mot cherché et adresse illisibles : jamais « [object Object] »", async () => {
    const kw = {
      searchKeywordsCounts: [
        { searchKeyword: {}, insightsValue: { value: "3" } },
        { searchKeyword: "brunch", insightsValue: { value: "2" } },
      ],
    };
    expect((await fetchSearchKeywords("t", LOC, "2026-11", google(kw))).map((k) => k.keyword)).toEqual(["brunch"]);
    const info = await fetchFicheInfo(
      "t",
      LOC,
      google({ storefrontAddress: { addressLines: [{}, "1 rue X"], locality: "Lyon" } }),
    );
    expect(info.address).toBe("1 rue X, Lyon");
  });
  it("jour impossible dans les horaires exceptionnels, attribut ou lien vide : la fiche s'ouvre", async () => {
    const bad = { startDate: { year: 2026, month: -1, day: 3 }, closed: true };
    const ok = { startDate: { year: 2026, month: 12, day: 25 }, closed: true };
    expect(fromGoogleSpecialHours({ specialHourPeriods: [bad, ok] }).map((d) => d.date)).toEqual(["", "2026-12-25"]);
    expect((await readAttributes("t", LOC, google({ attributes: [null] }))).defs).toEqual([]);
    expect(await listBookingLinks("t", LOC, google({ placeActionLinks: [null] }))).toEqual([]);
  });
});
