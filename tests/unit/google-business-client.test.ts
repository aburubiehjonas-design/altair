import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GoogleError,
  classifyError,
  defaultFetcher,
  listLocations,
  listReviews,
  mapReview,
  updateReply,
  type GoogleFetcher,
} from "@/lib/google/business";
import * as client from "@/lib/google/business";

const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});

afterEach(() => vi.unstubAllGlobals());

describe("client Google Business Profile (aucun appel réel)", () => {
  it("defaultFetcher est refusé sous Vitest", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("réseau interdit");
    });
    expect(() => defaultFetcher()).toThrow(/interdit pendant les tests/);
  });

  it("mapReview : étoiles, anonyme, sans commentaire, note non précisée, jour à Paris", () => {
    const base = {
      name: "accounts/1/locations/2/reviews/r1",
      reviewId: "r1",
      starRating: "FOUR",
      reviewer: { displayName: "Marie Dupont" },
      comment: " Très bon ",
      createTime: "2026-11-29T23:30:00Z",
      updateTime: "2026-11-29T23:40:00Z",
    };
    const m = mapReview(base)!;
    expect(m).toMatchObject({
      externalId: "r1",
      externalName: base.name,
      rating: 4,
      author: "Marie Dupont",
      text: "Très bon",
      reviewedOn: "2026-11-30",
      reply: null,
    });
    expect(mapReview({ ...base, reviewer: { displayName: "X", isAnonymous: true } })!.author).toBeNull();
    expect(mapReview({ ...base, comment: undefined })!.text).toBeNull();
    expect(mapReview({ ...base, starRating: "STAR_RATING_UNSPECIFIED" })).toBeNull();
    expect(mapReview({ ...base, reviewId: undefined })).toBeNull();
    expect(mapReview({ ...base, starRating: "ONE" })!.rating).toBe(1);
    expect(
      mapReview({ ...base, reviewReply: { comment: "Merci", updateTime: "2026-11-30T08:00:00Z" } })!.reply,
    ).toEqual({ text: "Merci", at: new Date("2026-11-30T08:00:00Z") });
    expect(mapReview({ ...base, name: "../../evil" })!.externalName).toBeNull();
  });

  it("aucun flux OAuth propre : l'accès vient du compte Google relié (google-account, ADR-142)", () => {
    for (const k of ["authUrl", "exchangeCode", "googleOAuthConfig", "refreshAccessToken", "revokeToken", "newState"])
      expect(k in client).toBe(false);
  });

  it("classification des erreurs", () => {
    expect(classifyError(429, "")).toMatchObject({ retryable: true, status: 429 });
    expect(classifyError(503, "")).toMatchObject({ retryable: true });
    expect(
      classifyError(
        403,
        JSON.stringify({
          error: { status: "PERMISSION_DENIED", message: "Quota exceeded for quota metric ... limit 0" },
        }),
      ),
    ).toMatchObject({ code: "no_access", retryable: false });
    expect(classifyError(403, "")).toMatchObject({ code: "no_access" });
    expect(classifyError(404, "").message).toMatch(/introuvable|non vérifiée/);
    expect(classifyError(400, "")).toMatchObject({ retryable: false });
  });

  it("refus 400 : l'information à corriger est nommée, sans recopier Google (C04-266)", () => {
    const said = (details: unknown) => classifyError(400, JSON.stringify({ error: { message: "x", details } })).message;
    expect(said([{ errorDetails: [{ code: 3, field: "callToAction.url", message: "secret", value: "v" }] }])).toBe(
      "Demande refusée par Google. Vérifiez le lien, puis réessayez.",
    );
    expect(
      said([{ fieldViolations: [{ field: "phoneNumbers.primaryPhone" }, { field: "location.regularHours.periods" }] }]),
    ).toMatch(/Vérifiez le téléphone et les horaires, puis/);
    expect(said([{ reason: "PROFILE_DESCRIPTION_CONTAINS_URL", metadata: { field_mask: "profile" } }])).toMatch(
      /Vérifiez la description,/,
    );
    expect(said([{ reason: "INVALID_VALUE", metadata: { field_mask: "special_hours" } }])).toMatch(
      /les horaires exceptionnels/,
    );
    for (const odd of [undefined, "x", [null], [{ errorDetails: [null, { field: 4 }] }]])
      expect(said(odd)).toMatch(/Vérifiez ce que vous avez écrit, puis réessayez\.$/);
  });

  it("updateReply : refus local au-delà de 4096 octets, PUT …/reply sinon", async () => {
    const calls: string[] = [];
    const f: GoogleFetcher = async (url, init) => {
      calls.push(`${init.method} ${url}`);
      return res(200, { comment: "ok", reviewReplyState: "PUBLISHED" });
    };
    await expect(updateReply("t", "accounts/1/locations/2/reviews/3", "é".repeat(2049), f)).rejects.toBeInstanceOf(
      GoogleError,
    );
    expect(calls).toEqual([]);
    expect((await updateReply("t", "accounts/1/locations/2/reviews/3", "Merci !", f)).state).toBe("PUBLISHED");
    expect(calls).toEqual(["PUT https://mybusiness.googleapis.com/v4/accounts/1/locations/2/reviews/3/reply"]);
    await expect(updateReply("t", "accounts/1/../x", "Merci", f)).rejects.toThrow(/invalide/);
  });

  it("listReviews s'arrête au dernier avis connu ; listLocations reconstitue le chemin v4", async () => {
    const pages: GoogleFetcher = async (url) => {
      const u = new URL(url);
      expect(u.searchParams.get("orderBy")).toBe("updateTime desc");
      if (!u.searchParams.get("pageToken"))
        return res(200, { reviews: [{ reviewId: "a", updateTime: "2026-11-30T10:00:00Z" }], nextPageToken: "p2" });
      return res(200, {
        reviews: [
          { reviewId: "b", updateTime: "2026-11-20T10:00:00Z" },
          { reviewId: "c", updateTime: "2026-11-01T10:00:00Z" },
        ],
        nextPageToken: "p3",
      });
    };
    const r = await listReviews("t", "accounts/1/locations/2", { since: new Date("2026-11-10T00:00:00Z") }, pages);
    expect(r.items.map((x) => x.reviewId)).toEqual(["a", "b"]);
    const locs: GoogleFetcher = async (url) => {
      expect(new URL(url).searchParams.get("readMask")).toBe("name,title,storefrontAddress,metadata");
      return res(200, {
        locations: [
          {
            name: "locations/99",
            title: "Le Bistrot",
            storefrontAddress: { addressLines: ["1 rue X"], postalCode: "75001", locality: "Paris" },
          },
        ],
      });
    };
    expect(await listLocations("t", "accounts/1", locs)).toEqual([
      {
        accountName: "accounts/1",
        locationName: "accounts/1/locations/99",
        title: "Le Bistrot",
        address: "1 rue X, 75001 Paris",
        reviewUri: null,
      },
    ]);
  });
});

describe("Actualités Google : client localPosts (v0.133, aucun appel réel)", () => {
  const LOC = "accounts/1/locations/2";
  it("buildLocalPostBody : STANDARD, EVENT, OFFER, CALL sans adresse, image", () => {
    expect(
      client.buildLocalPostBody({
        topicType: "STANDARD",
        summary: "Bonjour",
        cta: { type: "BOOK", url: "https://r.test/x" },
      }),
    ).toEqual({
      languageCode: "fr",
      summary: "Bonjour",
      topicType: "STANDARD",
      callToAction: { actionType: "BOOK", url: "https://r.test/x" },
    });
    expect(
      client.buildLocalPostBody({
        topicType: "STANDARD",
        summary: "Appelez",
        cta: { type: "CALL", url: "https://ignored" },
      }).callToAction,
    ).toEqual({ actionType: "CALL" });
    const ev = client.buildLocalPostBody({
      topicType: "EVENT",
      summary: "Soirée",
      event: { title: "Jazz", startDate: "2026-12-05", startTime: "19:30", endDate: "2026-12-05", endTime: "23:00" },
    });
    expect(ev.event).toEqual({
      title: "Jazz",
      schedule: {
        startDate: { year: 2026, month: 12, day: 5 },
        endDate: { year: 2026, month: 12, day: 5 },
        startTime: { hours: 19, minutes: 30, seconds: 0, nanos: 0 },
        endTime: { hours: 23, minutes: 0, seconds: 0, nanos: 0 },
      },
    });
    const of = client.buildLocalPostBody({
      topicType: "OFFER",
      summary: "Offre",
      event: { title: "-10 %", startDate: "2026-12-01", endDate: "2026-12-07" },
      offer: { couponCode: "NOEL", redeemOnlineUrl: null, termsConditions: "Sur place" },
      imageUrl: "https://a.test/i.png",
    });
    expect(of.offer).toEqual({ couponCode: "NOEL", termsConditions: "Sur place" });
    // Sans heure : la journée entière, car Google exige les quatre champs (tour 76).
    expect((of.event as { schedule: Record<string, unknown> }).schedule).toMatchObject({
      startTime: { hours: 0, minutes: 0 },
      endTime: { hours: 23, minutes: 59 },
    });
    expect(of.media).toEqual([{ mediaFormat: "PHOTO", sourceUrl: "https://a.test/i.png" }]);
    // Un événement n'est jamais envoyé pour une simple nouveauté.
    expect(
      client.buildLocalPostBody({
        topicType: "STANDARD",
        summary: "x",
        event: { title: "t", startDate: "2026-12-01", endDate: "2026-12-02" },
      }).event,
    ).toBeUndefined();
  });

  it("createLocalPost / listLocalPosts / getLocalPost / deleteLocalPost : méthode, adresse, en-têtes, lecture", async () => {
    const seen: { method: string; url: string; auth: string | undefined; body?: string }[] = [];
    const f: GoogleFetcher = async (url, init) => {
      seen.push({ method: init.method, url, auth: init.headers.Authorization, body: init.body });
      if (init.method === "POST")
        return res(200, {
          name: `${LOC}/localPosts/p1`,
          state: "LIVE",
          searchUrl: "https://g.test/p1",
          summary: "Texte",
          createTime: "2026-12-01T09:00:00Z",
        });
      if (init.method === "DELETE") return res(200, {});
      if (url.includes("pageToken=t2"))
        return res(200, { localPosts: [{ name: `${LOC}/localPosts/p2`, summary: "Deux" }] });
      if (url.includes("/localPosts?"))
        return res(200, {
          localPosts: [{ name: `${LOC}/localPosts/p1`, summary: "Un", state: "PROCESSING" }, { name: "evil" }],
          nextPageToken: "t2",
        });
      return res(200, { name: `${LOC}/localPosts/p1`, state: "REJECTED" });
    };
    const c = await client.createLocalPost("tok", LOC, { topicType: "STANDARD", summary: "Texte" }, f);
    expect(c).toMatchObject({ name: `${LOC}/localPosts/p1`, state: "LIVE", searchUrl: "https://g.test/p1" });
    expect(seen[0]).toMatchObject({
      method: "POST",
      url: `https://mybusiness.googleapis.com/v4/${LOC}/localPosts`,
      auth: "Bearer tok",
    });
    expect(JSON.parse(seen[0]!.body!)).toEqual({ languageCode: "fr", summary: "Texte", topicType: "STANDARD" });
    const l = await client.listLocalPosts("tok", LOC, f);
    expect(l.map((x) => x.name)).toEqual([`${LOC}/localPosts/p1`, null, `${LOC}/localPosts/p2`]);
    expect((await client.getLocalPost("tok", `${LOC}/localPosts/p1`, f)).state).toBe("REJECTED");
    await client.updateLocalPostText("tok", `${LOC}/localPosts/p1`, "Texte corrigé", f);
    expect(seen.at(-1)).toMatchObject({
      method: "PATCH",
      url: `https://mybusiness.googleapis.com/v4/${LOC}/localPosts/p1?updateMask=summary`,
    });
    expect(JSON.parse(seen.at(-1)!.body!)).toEqual({ summary: "Texte corrigé" });
    await client.deleteLocalPost("tok", `${LOC}/localPosts/p1`, f);
    expect(seen.at(-1)).toMatchObject({
      method: "DELETE",
      url: `https://mybusiness.googleapis.com/v4/${LOC}/localPosts/p1`,
    });
  });

  it("refus locaux et classement des erreurs", async () => {
    const never: GoogleFetcher = async () => {
      throw new Error("ne doit pas être appelé");
    };
    await expect(
      client.createLocalPost("t", "../evil", { topicType: "STANDARD", summary: "x" }, never),
    ).rejects.toThrow(/invalide/);
    await expect(
      client.createLocalPost("t", LOC, { topicType: "STANDARD", summary: "x".repeat(1501) }, never),
    ).rejects.toThrow(/1 500/);
    await expect(client.deleteLocalPost("t", `${LOC}/reviews/r1`, never)).rejects.toThrow(/invalide/);
    const quota: GoogleFetcher = async () =>
      res(403, { error: { status: "PERMISSION_DENIED", message: "Quota exceeded limit 0" } });
    await expect(
      client.createLocalPost("t", LOC, { topicType: "STANDARD", summary: "Bonjour à tous" }, quota),
    ).rejects.toMatchObject({ code: "no_access" });
    const busy: GoogleFetcher = async () => res(503, {});
    await expect(
      client.createLocalPost("t", LOC, { topicType: "STANDARD", summary: "Bonjour à tous" }, busy),
    ).rejects.toMatchObject({ retryable: true });
    const down: GoogleFetcher = async () => {
      throw new Error("ECONNRESET");
    };
    await expect(client.listLocalPosts("t", LOC, down)).rejects.toBeInstanceOf(GoogleError);
  });
});

it("lien d'une actualité : une adresse web, jamais une autre sorte de lien (C13-231)", () => {
  expect(client.mapLocalPost({ searchUrl: "https://g.co/a" }).searchUrl).toBe("https://g.co/a");
  for (const searchUrl of ["javascript:alert(1)", "data:text/html,x", "//ailleurs.example", 3])
    expect(client.mapLocalPost({ searchUrl }).searchUrl).toBeNull();
});
