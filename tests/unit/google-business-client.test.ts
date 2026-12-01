import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleError, classifyError, defaultFetcher, listLocations, listReviews, mapReview, updateReply, type GoogleFetcher } from "@/lib/google/business";
import * as client from "@/lib/google/business";

const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({ status, headers: { get: () => null }, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });

afterEach(() => vi.unstubAllGlobals());

describe("client Google Business Profile (aucun appel réel)", () => {
  it("defaultFetcher est refusé sous Vitest", () => {
    vi.stubGlobal("fetch", () => { throw new Error("réseau interdit"); });
    expect(() => defaultFetcher()).toThrow(/interdit pendant les tests/);
  });

  it("mapReview : étoiles, anonyme, sans commentaire, note non précisée, jour à Paris", () => {
    const base = { name: "accounts/1/locations/2/reviews/r1", reviewId: "r1", starRating: "FOUR", reviewer: { displayName: "Marie Dupont" }, comment: " Très bon ", createTime: "2026-11-29T23:30:00Z", updateTime: "2026-11-29T23:40:00Z" };
    const m = mapReview(base)!;
    expect(m).toMatchObject({ externalId: "r1", externalName: base.name, rating: 4, author: "Marie Dupont", text: "Très bon", reviewedOn: "2026-11-30", reply: null });
    expect(mapReview({ ...base, reviewer: { displayName: "X", isAnonymous: true } })!.author).toBeNull();
    expect(mapReview({ ...base, comment: undefined })!.text).toBeNull();
    expect(mapReview({ ...base, starRating: "STAR_RATING_UNSPECIFIED" })).toBeNull();
    expect(mapReview({ ...base, reviewId: undefined })).toBeNull();
    expect(mapReview({ ...base, starRating: "ONE" })!.rating).toBe(1);
    expect(mapReview({ ...base, reviewReply: { comment: "Merci", updateTime: "2026-11-30T08:00:00Z" } })!.reply).toEqual({ text: "Merci", at: new Date("2026-11-30T08:00:00Z") });
    expect(mapReview({ ...base, name: "../../evil" })!.externalName).toBeNull();
  });

  it("aucun flux OAuth propre : l'accès vient du compte Google relié (google-account, ADR-142)", () => {
    for (const k of ["authUrl", "exchangeCode", "googleOAuthConfig", "refreshAccessToken", "revokeToken", "newState"]) expect(k in client).toBe(false);
  });

  it("classification des erreurs", () => {
    expect(classifyError(429, "")).toMatchObject({ retryable: true, status: 429 });
    expect(classifyError(503, "")).toMatchObject({ retryable: true });
    expect(classifyError(403, JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "Quota exceeded for quota metric ... limit 0" } }))).toMatchObject({ code: "no_access", retryable: false });
    expect(classifyError(403, "")).toMatchObject({ code: "no_access" });
    expect(classifyError(404, "").message).toMatch(/introuvable|non vérifiée/);
    expect(classifyError(400, "")).toMatchObject({ retryable: false });
  });

  it("updateReply : refus local au-delà de 4096 octets, PUT …/reply sinon", async () => {
    const calls: string[] = [];
    const f: GoogleFetcher = async (url, init) => { calls.push(`${init.method} ${url}`); return res(200, { comment: "ok", reviewReplyState: "PUBLISHED" }); };
    await expect(updateReply("t", "accounts/1/locations/2/reviews/3", "é".repeat(2049), f)).rejects.toBeInstanceOf(GoogleError);
    expect(calls).toEqual([]);
    expect((await updateReply("t", "accounts/1/locations/2/reviews/3", "Merci !", f)).state).toBe("PUBLISHED");
    expect(calls).toEqual(["PUT https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/3/reply"]);
    await expect(updateReply("t", "accounts/1/../x", "Merci", f)).rejects.toThrow(/invalide/);
  });

  it("listReviews s'arrête au dernier avis connu ; listLocations reconstitue le chemin v4", async () => {
    const pages: GoogleFetcher = async (url) => {
      const u = new URL(url);
      expect(u.searchParams.get("orderBy")).toBe("updateTime desc");
      if (!u.searchParams.get("pageToken")) return res(200, { reviews: [{ reviewId: "a", updateTime: "2026-11-30T10:00:00Z" }], nextPageToken: "p2" });
      return res(200, { reviews: [{ reviewId: "b", updateTime: "2026-11-20T10:00:00Z" }, { reviewId: "c", updateTime: "2026-11-01T10:00:00Z" }], nextPageToken: "p3" });
    };
    const r = await listReviews("t", "accounts/1/locations/2", { since: new Date("2026-11-10T00:00:00Z") }, pages);
    expect(r.items.map((x) => x.reviewId)).toEqual(["a", "b"]);
    const locs: GoogleFetcher = async (url) => {
      expect(new URL(url).searchParams.get("readMask")).toBe("name,title,storefrontAddress,metadata");
      return res(200, { locations: [{ name: "locations/99", title: "Le Bistrot", storefrontAddress: { addressLines: ["1 rue X"], postalCode: "75001", locality: "Paris" } }] });
    };
    expect(await listLocations("t", "accounts/1", locs)).toEqual([{ accountName: "accounts/1", locationName: "accounts/1/locations/99", title: "Le Bistrot", address: "1 rue X, 75001 Paris" }]);
  });
});
