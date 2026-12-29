/**
 * Reprise des anciens avis Google (v0.303) : une lecture s'arrête à 1 000 avis (20 pages de 50) ; chaque synchronisation
 * suivante reprend 1 000 avis plus loin grâce au jeton de page Google, jusqu'au dernier. Une fiche lue avant la v0.303
 * (sans jeton) relit une fois depuis le début. Refus de la reprise : 3 essais, puis relue depuis le début 6 heures après.
 * Google n'est JAMAIS appelé : un faux Google paginé (fetcher injecté) répond.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/account/google-account";
import { setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/marketing/google-business";
import { getSettings, saveSettings } from "@/lib/services/marketing/reputation-reglages";
import { getReviewCard } from "@/lib/services/marketing/review-card";
import { getAutopublish } from "@/lib/services/marketing/review-autopublish";
import type { GoogleEstConfig } from "@/lib/services/marketing/google-connection";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const SCOPE = "https://www.googleapis.com/auth/business.manage";
const ACCESS = "ya29.access-token-SECRET";
const LOC10 = "accounts/1/locations/10",
  LOC11 = "accounts/1/locations/11",
  LOC12 = "accounts/1/locations/12",
  LOC13 = "accounts/1/locations/13",
  LOC14 = "accounts/1/locations/14";
type GReview = {
  name: string;
  reviewId: string;
  starRating: string;
  reviewer: { displayName: string };
  comment: string;
  createTime: string;
  updateTime: string;
};
const store = new Map<string, GReview[]>([
  [LOC10, []],
  [LOC11, []],
  [LOC12, []],
  [LOC13, []],
  [LOC14, []],
]);
/** Avis que Google compte sans les montrer. */
let hidden = 0;
const listCalls: string[] = [];
let failTokens = 0,
  failStatus = 400;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  if (u.host === "oauth2.googleapis.com" && u.pathname === "/token")
    return res(200, {
      access_token: ACCESS,
      expires_in: 3600,
      refresh_token: "1//refresh-SECRET",
      scope: `openid email profile ${SCOPE}`,
    });
  if (init.headers.Authorization !== `Bearer ${ACCESS}`) return res(401, {});
  if (u.host === "openidconnect.googleapis.com")
    return res(200, { email: "fiche@gmail.com", email_verified: true, name: "Fiche" });
  if (u.pathname === "/v1/accounts") return res(200, { accounts: [{ name: "accounts/1", accountName: "Fiche" }] });
  if (u.pathname === "/v1/accounts/1/locations")
    return res(200, {
      locations: [
        {
          name: "locations/10",
          title: "Grande fiche",
          metadata: {
            newReviewUri: "https://search.google.com/local/writereview?placeid=PLACE10",
            mapsUri: "https://maps.google.com/?cid=10",
          },
        },
        { name: "locations/11", title: "Autre fiche" },
        { name: "locations/12", title: "Fiche 12" },
        { name: "locations/13", title: "Fiche 13" },
        { name: "locations/14", title: "Fiche 14" },
      ],
    });
  const m = u.pathname.match(/^\/v4\/(accounts\/1\/locations\/\d+)\/reviews$/);
  if (m) {
    const token = u.searchParams.get("pageToken");
    listCalls.push(`${m[1]} ${token ?? "-"}`);
    if (token && failTokens > 0) {
      failTokens--;
      return res(failStatus, { error: { status: "REFUS" } });
    }
    const list = [...(store.get(m[1]!) ?? [])].sort((a, b) => b.updateTime.localeCompare(a.updateTime));
    const size = Number(u.searchParams.get("pageSize") ?? "50"),
      from = token ? Number(token.slice(1)) : 0;
    const next = from + size < list.length ? `p${from + size}` : undefined;
    return res(200, {
      reviews: list.slice(from, from + size),
      totalReviewCount: list.length + hidden,
      averageRating: 4.5,
      ...(next ? { nextPageToken: next } : {}),
    });
  }
  return res(404, {});
};
const http: HttpFetcher = async (url, init) => {
  const r = await fake(url, {
    method: (init?.method ?? "GET") as "GET" | "POST",
    headers: init?.headers ?? {},
    body: init?.body,
  });
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    json: async () => JSON.parse(await r.text()) as unknown,
  };
};
let seq = 0;
function fill(loc: string, n: number, start: Date) {
  for (let i = 0; i < n; i++) {
    const id = `rev${++seq}`,
      t = new Date(start.getTime() - i * 3_600_000).toISOString();
    store.get(loc)!.push({
      name: `${loc}/reviews/${id}`,
      reviewId: id,
      starRating: "FIVE",
      reviewer: { displayName: `Client ${seq}` },
      comment: `Avis ${seq}`,
      createTime: t,
      updateTime: t,
    });
  }
}
const T0 = new Date("2026-12-10T16:00:00Z");
const later = (min: number) => new Date(T0.getTime() + min * 60_000);
let A: Awaited<ReturnType<typeof makeTenant>>, est1: string, est2: string, companyId: string;
/** Un restaurant de plus, sa fiche reliée, avec `n` avis chez Google. */
async function autreFiche(loc: string, n: number) {
  const est = (await createEstablishment(A.ctx, { companyId, name: `Restaurant ${loc}` })).id;
  await setEstablishmentLocation(A.ctx, est, loc, T0, db, fake);
  fill(loc, n, new Date("2026-12-10T12:00:00Z"));
  return est;
}
const stored = async (est: string) =>
  Number(
    (
      await db
        .select({ n: count() })
        .from(schema.reviews)
        .where(and(eq(schema.reviews.establishmentId, est), eq(schema.reviews.source, "google")))
    )[0]!.n,
  );
const cfgOf = async (est: string) =>
  ((
    await db.select().from(schema.integrationConnections).where(eq(schema.integrationConnections.establishmentId, est))
  )[0]!.publicConfig ?? {}) as GoogleEstConfig;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Reprise");
  const co = await createCompany(A.ctx, { legalName: "Reprise SAS" });
  companyId = co.id;
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grand restaurant" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Ancien restaurant" })).id;
  const { url, cookie } = beginGoogleConnect(A.ctx, T0);
  await finishGoogleConnect(
    A.ctx,
    { code: "code-ok", state: new URL(url).searchParams.get("state") },
    cookie,
    db,
    http,
    T0,
  );
  await setEstablishmentLocation(A.ctx, est1, LOC10, T0, db, fake);
  await setEstablishmentLocation(A.ctx, est2, LOC11, T0, db, fake);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("reprise des anciens avis Google", () => {
  it("2 300 avis : 1 000 par lecture, la suivante reprend plus loin, puis plus rien à reprendre", async () => {
    fill(LOC10, 2300, new Date("2026-12-10T12:00:00Z"));
    expect(await syncGoogleReviews(A.ctx, est1, T0, db, fake)).toMatchObject({
      added: 1000,
      truncated: true,
      error: null,
    });
    expect(await cfgOf(est1)).toMatchObject({ backfillToken: "p1000", backfillDone: false });
    // Un nouvel avis arrive entre deux lectures : il est lu tout de suite ; la liste décalée d'un cran ne crée ni trou ni doublon.
    fill(LOC10, 1, new Date("2026-12-10T16:10:00Z"));
    expect(await syncGoogleReviews(A.ctx, est1, later(30), db, fake)).toMatchObject({ added: 1000, truncated: true });
    expect(await syncGoogleReviews(A.ctx, est1, later(60), db, fake)).toMatchObject({ added: 301, truncated: false });
    expect(await stored(est1)).toBe(2301);
    expect(await cfgOf(est1)).toMatchObject({ backfillToken: null, backfillDone: true });
    // Terminé : plus aucune relecture des anciennes pages, deux passes de suite ne créent rien.
    listCalls.length = 0;
    expect(await syncGoogleReviews(A.ctx, est1, later(90), db, fake)).toMatchObject({
      added: 0,
      updated: 0,
      truncated: false,
    });
    expect(listCalls.every((c) => c.endsWith(" -"))).toBe(true);
    expect(await stored(est1)).toBe(2301);
  }, 30_000); // 2 300 avis insérés : plus de 5 s sur la CI chargée

  it("fiche lue avant la v0.303 (1 000 avis, sans jeton) : relue une fois depuis le début, puis reprise jusqu'au bout", async () => {
    fill(LOC11, 1500, new Date("2026-12-09T12:00:00Z"));
    await syncGoogleReviews(A.ctx, est2, T0, db, fake);
    expect(await stored(est2)).toBe(1000);
    // État d'une fiche synchronisée par la v0.302 : aucun champ de reprise.
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.establishmentId, est2));
    const { backfillToken: _t, backfillDone: _d, ...old } = (c!.publicConfig ?? {}) as GoogleEstConfig;
    await db
      .update(schema.integrationConnections)
      .set({ publicConfig: old })
      .where(eq(schema.integrationConnections.id, c!.id));
    expect(await syncGoogleReviews(A.ctx, est2, later(30), db, fake)).toMatchObject({ added: 0, truncated: true });
    expect(await syncGoogleReviews(A.ctx, est2, later(60), db, fake)).toMatchObject({ added: 500, truncated: false });
    expect(await stored(est2)).toBe(1500);
    expect(await cfgOf(est2)).toMatchObject({ backfillDone: true });
  }, 30_000); // 1 500 avis insérés : près de 5 s en local, plus sur la CI chargée

  it("jeton de reprise refusé : erreur gardée, nouvel essai, arrêt après 3 refus ; les nouveaux avis restent lus", async () => {
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.establishmentId, est2));
    await db
      .update(schema.integrationConnections)
      .set({
        publicConfig: {
          ...(c!.publicConfig as GoogleEstConfig),
          backfillToken: "p999999",
          backfillDone: false,
          backfillFailures: 0,
        },
      })
      .where(eq(schema.integrationConnections.id, c!.id));
    failTokens = 3;
    fill(LOC11, 1, new Date("2026-12-10T17:00:00Z"));
    expect(await syncGoogleReviews(A.ctx, est2, later(120), db, fake)).toMatchObject({
      added: 1,
      error: null,
      truncated: true,
    });
    expect(await cfgOf(est2)).toMatchObject({ backfillToken: "p999999", backfillFailures: 1 });
    expect((await cfgOf(est2)).backfillError).toBeTruthy();
    await syncGoogleReviews(A.ctx, est2, later(150), db, fake);
    expect(await syncGoogleReviews(A.ctx, est2, later(180), db, fake)).toMatchObject({ error: null, truncated: false });
    expect(await cfgOf(est2)).toMatchObject({ backfillToken: null, backfillDone: true, backfillFailures: 0 });
    expect(await stored(est2)).toBe(1501);
  });

  it("tour 111 : Google saturé pendant l'import, les anciens avis arrivent quand même tous", async () => {
    const est = await autreFiche(LOC12, 2500);
    expect(await syncGoogleReviews(A.ctx, est, T0, db, fake)).toMatchObject({ added: 1000, truncated: true });
    failStatus = 429;
    failTokens = 5;
    for (let i = 1; i <= 5; i++) await syncGoogleReviews(A.ctx, est, later(i), db, fake);
    // La panne dure plus de 3 lectures : rien n'est abandonné, et l'écran le dit.
    expect(await cfgOf(est)).toMatchObject({ backfillToken: "p1000", backfillDone: false });
    expect((await cfgOf(est)).backfillError).toContain("Trop de requêtes");
    await syncGoogleReviews(A.ctx, est, later(6), db, fake);
    await syncGoogleReviews(A.ctx, est, later(7), db, fake);
    expect(await stored(est)).toBe(2500);
    expect(await cfgOf(est)).toMatchObject({ backfillDone: true, backfillError: null });
  }, 30_000);

  it("tour 111 : jeton refusé pour de bon, l'écran le dit encore après, puis l'import repart du début et se termine", async () => {
    const est = await autreFiche(LOC13, 1500);
    await syncGoogleReviews(A.ctx, est, T0, db, fake);
    failStatus = 400;
    failTokens = 3;
    for (let i = 1; i <= 4; i++) await syncGoogleReviews(A.ctx, est, later(i), db, fake);
    expect(await cfgOf(est)).toMatchObject({ backfillToken: null, backfillDone: true });
    expect((await cfgOf(est)).backfillError).toBeTruthy();
    // Pas de relecture complète à chaque minute en attendant.
    listCalls.length = 0;
    await syncGoogleReviews(A.ctx, est, later(60), db, fake);
    expect(listCalls).toHaveLength(1);
    await syncGoogleReviews(A.ctx, est, later(6 * 60 + 5), db, fake);
    await syncGoogleReviews(A.ctx, est, later(6 * 60 + 6), db, fake);
    expect(await stored(est)).toBe(1500);
    expect(await cfgOf(est)).toMatchObject({ backfillDone: true, backfillError: null });
  }, 30_000);

  it("tour 111 : avis comptés par Google mais jamais montrés, la liste n'est relue qu'une fois par semaine", async () => {
    const est = await autreFiche(LOC14, 60);
    await syncGoogleReviews(A.ctx, est, T0, db, fake);
    hidden = 4;
    const full = async (at: Date) => {
      listCalls.length = 0;
      await syncGoogleReviews(A.ctx, est, at, db, fake);
      return listCalls.some((c) => !c.endsWith(" -"));
    };
    await full(later(1));
    expect(await full(later(2))).toBe(false);
    expect(await full(later(24 * 60))).toBe(false);
    expect(await full(later(8 * 24 * 60))).toBe(true);
    expect(await full(later(8 * 24 * 60 + 1))).toBe(false);
    hidden = 0;
    expect(await stored(est)).toBe(60);
  }, 30_000);

  it("lien « laisser un avis » : repris de la fiche Google reliée, prioritaire sur un lien collé ; sans fiche, le lien collé", async () => {
    await saveSettings(A.ctx, est1, { reviewUrl: "https://g.page/r/ancien/review", signature: null });
    const s1 = await getSettings(A.ctx, est1);
    expect(s1).toMatchObject({
      reviewUrl: "https://search.google.com/local/writereview?placeid=PLACE10",
      googleReviewUrl: "https://search.google.com/local/writereview?placeid=PLACE10",
      manualReviewUrl: "https://g.page/r/ancien/review",
    });
    expect((await getReviewCard(A.ctx, est1)).reviewUrl).toBe(s1.googleReviewUrl);
    // Fiche sans lien chez Google (location 11) : le lien collé à la main reste utilisé.
    await saveSettings(A.ctx, est2, { reviewUrl: "https://g.page/r/autre/review", signature: null });
    expect(await getSettings(A.ctx, est2)).toMatchObject({
      reviewUrl: "https://g.page/r/autre/review",
      googleReviewUrl: null,
    });
  });

  it("délai de publication en minutes : réglage d'avant la v0.303 (heures) relu en minutes", async () => {
    await db.insert(schema.reviewAutopublish).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est1,
      levels: { "5": { enabled: false, delayHours: 2 } } as never,
      updatedBy: A.ctx.userId,
      updatedAt: T0,
    });
    const auto = await getAutopublish(A.ctx, est1);
    expect(auto.levels["5"]).toEqual({ enabled: false, delayMinutes: 120 });
    expect(auto.levels["1"]).toEqual({ enabled: false, delayMinutes: 2880 });
  });
});
