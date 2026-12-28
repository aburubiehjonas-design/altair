/**
 * Fiabilité Google (audit 360°, chantier 21) : une fiche refusée n'arrête pas les autres, une réponse ou une actualité refusée
 * après coup est signalée et redevient modifiable, une réponse relue part sur Google depuis la page de l'avis.
 * Google n'est JAMAIS appelé : un faux Google (fetcher injecté) répond, et `fetch` lève une erreur s'il était utilisé.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, like, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { runGoogleReviews } from "@/lib/services/marketing/google-business";
import { REPLY_NOT_VISIBLE } from "@/lib/google/moderation";
import { recheckPublished } from "@/lib/services/marketing/google-moderation";
import { versionTexte } from "@/lib/marketing/version-vue";
import {
  canPublishReply,
  editScheduledReply,
  publishReply,
  removePublishedReply,
} from "@/lib/services/marketing/avis-auto-actions";
import { REMOVED_BY_PERSON } from "@/lib/reputation/reponse-annulee";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const ACCESS = "ya29.access-token-SECRET";
const LOC1 = "accounts/1/locations/10",
  LOC2 = "accounts/1/locations/11";
const C = schema.integrationConnections,
  P = schema.reviewPublications,
  V = schema.reviews,
  G = schema.googlePosts;

type Reply = { comment: string; updateTime: string; reviewReplyState?: string; policyViolation?: string };
type GReview = {
  name: string;
  reviewId: string;
  starRating: string;
  comment: string;
  createTime: string;
  reply?: Reply;
};
const store = new Map<string, GReview[]>([
  [LOC1, []],
  [LOC2, []],
]);
const calls: string[] = [];
/** Refus d'une fiche (droits) ; état donné aux réponses et aux actualités relues. */
let refused: string | null = null;
/** Fiche introuvable chez Google (404 partout). */
let missing: string | null = null;
let postState: string | 404 = "PROCESSING";
/** Google refuse d'enregistrer la réponse (400, inutile d'insister). */
let putRefused = false;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const shown = ({ reply, ...r }: GReview) => ({
  ...r,
  updateTime: r.createTime,
  ...(reply ? { reviewReply: reply } : {}),
});
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  calls.push(`${init.method} ${u.pathname}`);
  // Liste des actualités de la fiche : vide, sauf si la fiche elle-même est introuvable.
  const listing = u.pathname.match(/^\/v4\/(.+)\/localPosts$/);
  if (listing) return listing[1] === missing ? res(404, {}) : res(200, { localPosts: [] });
  const post = u.pathname.match(/\/localPosts\/(\w+)$/);
  if (post)
    return postState === 404
      ? res(404, {})
      : res(200, { name: u.pathname.slice(4), state: postState, searchUrl: "https://g.test/p" });
  const m = u.pathname.match(/^\/v4\/(accounts\/\d+\/locations\/\d+)\/reviews(?:\/([\w-]+))?(\/reply)?$/);
  if (!m) return res(404, {});
  if (m[1] === missing) return res(404, {});
  if (m[1] === refused) return res(403, { error: { status: "PERMISSION_DENIED", message: "no permission" } });
  const list = store.get(m[1]!)!;
  if (!m[2]) return res(200, { reviews: list.map(shown), totalReviewCount: list.length, averageRating: 5 });
  const r = list.find((x) => x.reviewId === m[2]);
  if (!r) return res(404, {});
  if (!m[3]) return res(200, shown(r));
  if (init.method === "DELETE") {
    if (!r.reply) return res(404, {});
    delete r.reply;
    return res(200, {});
  }
  if (putRefused) return res(400, { error: { status: "INVALID_ARGUMENT", message: "bad" } });
  const { comment } = JSON.parse(init.body!) as { comment: string };
  r.reply = { comment, updateTime: new Date().toISOString(), reviewReplyState: "PENDING" };
  return res(200, r.reply);
};
const addReview = (loc: string, id: string, createTime: string) => {
  const r: GReview = {
    name: `${loc}/reviews/${id}`,
    reviewId: id,
    starRating: "FIVE",
    comment: "Très bon",
    createTime,
  };
  store.get(loc)!.push(r);
  return r;
};
const puts = () => calls.filter((c) => c.startsWith("PUT")).length;
const at = (iso: string) => new Date(iso);
const review = async (ext: string) => (await db.select().from(V).where(eq(V.externalId, ext)))[0]!;
const pub = async (id: string) => (await db.select().from(P).where(eq(P.reviewId, id)))[0]!;

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;
const account = async () =>
  (
    await db
      .select()
      .from(C)
      .where(and(eq(C.organizationId, A.ctx.organizationId), eq(C.provider, GOOGLE_ACCOUNT_PROVIDER)))
  )[0]!;
const listing = async (est: string) => (await db.select().from(C).where(eq(C.establishmentId, est)))[0]!;
const notices = async (title: RegExp) =>
  (
    await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, A.ctx.organizationId))
  ).filter((n) => title.test(n.title));
const audits = async (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, action)));

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Fiabilité", "owner", ["marketing"]);
  B = await makeTenant("Autre", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fiabilité SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  await db.insert(C).values([
    {
      organizationId: A.ctx.organizationId,
      establishmentId: null,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: sealGoogleTokens({ accessToken: ACCESS, refreshToken: "r", expiresAt: "2030-01-01T00:00:00Z" }),
      publicConfig: { connectedBy: A.userId, connectedAt: "2026-11-01T00:00:00Z", businessProfile: true },
    },
    ...[
      [est1, LOC1, "Bistrot"],
      [est2, LOC2, "Brasserie"],
    ].map(([establishmentId, locationName, title]) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: establishmentId!,
      provider: "google_business",
      status: "connected" as const,
      publicConfig: { accountName: "accounts/1", locationName, title },
    })),
  ]);
  addReview(LOC1, "un", "2026-12-20T09:00:00Z");
  addReview(LOC2, "deux", "2026-12-20T09:00:00Z");
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});
beforeEach(() => {
  calls.length = 0;
});

describe("une fiche refusée par Google", () => {
  it("n'arrête ni le compte ni l'autre établissement ; prévenu une fois, journalisé une fois, relue toutes les 5 min", async () => {
    refused = LOC1;
    for (const m of ["10:00", "10:01", "10:06"]) await runGoogleReviews(at(`2026-12-20T${m}:00Z`), db, fake);
    expect((await account()).status).toBe("connected");
    expect((await listing(est1)).lastError).toMatch(/droits insuffisants/);
    expect(await review("deux")).toBeTruthy();
    expect(calls.filter((c) => c === `GET /v4/${LOC1}/reviews`)).toHaveLength(2); // 10 h 00 et 10 h 06
    expect(calls.filter((c) => c === `GET /v4/${LOC2}/reviews`)).toHaveLength(3);
    expect(await notices(/Fiche Google non lue : Bistrot/)).toHaveLength(1);
    expect((await audits("google.sync")).filter((a) => a.entityId === est1)).toHaveLength(1);
  });

  it("droits rendus : la fiche repart seule ; un compte bloqué par une ancienne version est rouvert", async () => {
    refused = null;
    await db
      .update(C)
      .set({ status: "error", lastError: "Accès refusé par Google : droits insuffisants sur cette fiche." })
      .where(eq(C.id, (await account()).id));
    await runGoogleReviews(at("2026-12-20T10:12:00Z"), db, fake);
    expect(await account()).toMatchObject({ status: "connected", lastError: null });
    const l = await listing(est1);
    expect(l.lastError).toBeNull();
    expect(l.publicConfig).toMatchObject({ accessAlertAt: null });
    expect(await review("un")).toBeTruthy();
  });
});

describe("« Publier sur Google »", () => {
  it("droits, isolation, texte vérifié", async () => {
    const { id } = await review("un");
    await expect(publishReply({ ...A.ctx, role: "viewer" }, id, "Merci beaucoup")).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(publishReply(B.ctx, id, "Merci beaucoup")).rejects.toThrow(/introuvable/);
    await expect(publishReply(A.ctx, "x", "Merci beaucoup")).rejects.toThrow(/introuvable/);
    await expect(publishReply(A.ctx, id, "ok")).rejects.toThrow(/trop courte/);
    await expect(publishReply(A.ctx, id, "Bonjour @[Prénom], merci")).rejects.toThrow(/ne sera pas remplacé/);
    expect(await canPublishReply(A.ctx, await review("un"))).toBe(true);
    expect(await canPublishReply(A.ctx, { ...(await review("un")), source: "tripadvisor" })).toBe(false);
    expect(await canPublishReply(A.ctx, { ...(await review("un")), externalName: null })).toBe(false);
  });

  it("part au passage suivant, une seule fois, avec les droits de la personne", async () => {
    const { id } = await review("un");
    await publishReply(A.ctx, id, "Merci beaucoup, à bientôt !\r\n", at("2026-12-20T11:00:00Z"));
    expect(await pub(id)).toMatchObject({ status: "scheduled", requestedBy: A.userId });
    // Écrite par un collègue pendant ce temps : jamais remplacée sans être lue ; la même, renvoyée après une coupure, passe.
    await expect(publishReply(A.ctx, id, "Un autre texte", at("2026-12-20T11:00:20Z"))).rejects.toThrow(/déjà prévue/);
    await publishReply(A.ctx, id, "Merci beaucoup, à bientôt !", at("2026-12-20T11:00:30Z"));
    expect(await pub(id)).toMatchObject({ status: "scheduled", text: "Merci beaucoup, à bientôt !" });
    await runGoogleReviews(at("2026-12-20T11:01:00Z"), db, fake);
    await runGoogleReviews(at("2026-12-20T11:02:00Z"), db, fake);
    expect(puts()).toBe(1);
    expect(await pub(id)).toMatchObject({ status: "published", googleReplyState: "PENDING" });
    expect(await review("un")).toMatchObject({ replyText: "Merci beaucoup, à bientôt !" });
    await expect(publishReply(A.ctx, id, "Une autre réponse")).rejects.toThrow(/déjà une réponse/);
  });

  it("refusée ensuite par Google : signalée avec le motif, avis de nouveau à répondre, puis corrigée et republiée", async () => {
    const { id } = await review("un");
    const g = store.get(LOC1)![0]!;
    g.reply = { ...g.reply!, reviewReplyState: "REJECTED", policyViolation: "ADVERTISING_AND_SOLICITATION" };
    // Refus donné dès l'envoi (état REJECTED dans la réponse de Google) : traité aussi.
    await db.update(P).set({
      googleReplyState: "REJECTED",
      publishedAt: at("2026-12-20T11:01:00Z"),
      updatedAt: at("2026-12-20T11:01:00Z"),
    });
    expect(await recheckPublished(A.ctx.organizationId, at("2026-12-20T11:05:00Z"), db, fake)).toMatchObject({
      checked: 0,
    }); // pas avant 10 minutes
    const r = await runGoogleReviews(at("2026-12-20T11:12:00Z"), db, fake);
    expect(r.rejected).toBe(1);
    expect(await pub(id)).toMatchObject({
      status: "blocked",
      googleReplyState: "REJECTED",
      text: "Merci beaucoup, à bientôt !",
      lastError: expect.stringMatching(/publicitaire/),
    });
    expect(await review("un")).toMatchObject({ replyText: null, repliedAt: null });
    expect(await notices(/Réponse refusée par Google/)).toHaveLength(1);
    expect(await audits("review.reply_rejected")).toHaveLength(1);
    // La réponse refusée n'est pas recopiée à la lecture suivante.
    await runGoogleReviews(at("2026-12-20T11:14:00Z"), db, fake);
    expect((await review("un")).replyText).toBeNull();
    // Réponse réécrite par un collègue depuis l'ouverture de la page : jamais remplacée sans être lue.
    await expect(
      editScheduledReply(
        A.ctx,
        id,
        "Merci pour votre visite.",
        at("2026-12-20T11:15:00Z"),
        undefined,
        versionTexte("Un texte affiché plus tôt."),
      ),
    ).rejects.toThrow(/modifié par quelqu'un/);
    await editScheduledReply(A.ctx, id, "Merci pour votre visite.", at("2026-12-20T11:15:00Z"));
    await runGoogleReviews(at("2026-12-20T11:16:00Z"), db, fake);
    expect(puts()).toBe(1);
    expect(await pub(id)).toMatchObject({ status: "published", googleReplyState: "PENDING", lastError: null });
  });

  it("acceptée : plus jamais relue ; retirée chez Google : signalée sans toucher au texte", async () => {
    const { id } = await review("un");
    const g = store.get(LOC1)![0]!;
    const set = (googleReplyState: string | null) =>
      db
        .update(P)
        .set({ googleReplyState, publishedAt: at("2026-12-20T12:00:00Z"), updatedAt: at("2026-12-20T12:00:00Z") })
        .where(eq(P.reviewId, id));
    await set("PENDING");
    g.reply = { ...g.reply!, reviewReplyState: "APPROVED" };
    const org = A.ctx.organizationId;
    expect((await recheckPublished(org, at("2026-12-20T12:11:00Z"), db, fake)).checked).toBe(1);
    expect((await pub(id)).googleReplyState).toBe("APPROVED");
    expect((await recheckPublished(org, at("2026-12-20T20:00:00Z"), db, fake)).checked).toBe(0);
    await set(null);
    g.reply = undefined;
    expect((await recheckPublished(org, at("2026-12-20T19:00:00Z"), db, fake)).gone).toBe(1);
    expect(await pub(id)).toMatchObject({ status: "published", googleReplyState: "DELETED" });
    expect((await review("un")).replyText).toBe("Merci pour votre visite.");
    await set(null);
    store.set(LOC1, []);
    expect((await recheckPublished(org, at("2026-12-20T19:00:00Z"), db, fake)).gone).toBe(1);
  });

  it("fiche devenue illisible : la réponse n'est pas dite retirée", async () => {
    const { id } = await review("un");
    await db
      .update(P)
      .set({
        googleReplyState: null,
        lastError: null,
        publishedAt: at("2026-12-20T12:00:00Z"),
        updatedAt: at("2026-12-20T12:00:00Z"),
      })
      .where(eq(P.reviewId, id));
    missing = LOC1;
    expect((await recheckPublished(A.ctx.organizationId, at("2026-12-20T19:00:00Z"), db, fake)).gone).toBe(0);
    expect(await pub(id)).toMatchObject({ googleReplyState: null, lastError: null });
    missing = null;
  });

  it("retirée plus tard chez Google : signalée par la lecture, puis la même réponse repart", async () => {
    const { id } = await review("un");
    const g = addReview(LOC1, "un", "2026-12-20T09:00:00Z");
    await db
      .update(P)
      .set({ googleReplyState: "APPROVED", lastError: null, publishedAt: at("2026-12-20T12:00:00Z") })
      .where(eq(P.reviewId, id));
    const text = (await review("un")).replyText!;
    await expect(publishReply(A.ctx, id, text, at("2026-12-21T08:59:00Z"), db, text)).rejects.toThrow(/déjà en ligne/);
    await runGoogleReviews(at("2026-12-21T09:00:00Z"), db, fake);
    expect(await pub(id)).toMatchObject({ googleReplyState: "DELETED", lastError: REPLY_NOT_VISIBLE });
    expect((await review("un")).replyText).toBe(text);
    await publishReply(A.ctx, id, text, at("2026-12-21T09:01:00Z"), db, text);
    await runGoogleReviews(at("2026-12-21T09:02:00Z"), db, fake);
    expect(g.reply?.comment).toBe(text);
    expect(await pub(id)).toMatchObject({ status: "published", googleReplyState: "PENDING", lastError: null });
    // Absence passagère : l'avertissement disparaît quand Google montre de nouveau la réponse.
    await db.update(P).set({ googleReplyState: "DELETED", lastError: REPLY_NOT_VISIBLE }).where(eq(P.reviewId, id));
    await runGoogleReviews(at("2026-12-21T09:03:00Z"), db, fake);
    expect(await pub(id)).toMatchObject({ googleReplyState: "APPROVED", lastError: null });
  });

  it("réponse écrite puis retirée directement sur Google : l'avis redevient à répondre, le texte reste au journal", async () => {
    const g = store.get(LOC2)![0]!;
    g.reply = { comment: "Merci à vous", updateTime: "2026-12-21T09:10:00Z" };
    await runGoogleReviews(at("2026-12-21T09:11:00Z"), db, fake);
    expect(await review("deux")).toMatchObject({ replyText: "Merci à vous", replyOrigin: "google" });
    g.reply = undefined;
    await runGoogleReviews(at("2026-12-21T09:20:00Z"), db, fake);
    expect((await review("deux")).replyText).toBe("Merci à vous"); // moins d'une heure : on attend
    await runGoogleReviews(at("2026-12-21T11:00:00Z"), db, fake);
    const v = await review("deux");
    expect(v).toMatchObject({ replyText: null, repliedAt: null, replyOrigin: null });
    expect((await audits("review.reply_gone")).find((a) => a.entityId === v.id)?.before).toMatchObject({
      reply: "Merci à vous",
    });
  });

  it("interrompue au dernier essai : ne reste pas « en cours » pour toujours", async () => {
    const { id } = await review("un");
    await db
      .update(P)
      .set({ status: "publishing", attempts: 5, updatedAt: at("2026-12-20T12:00:00Z") })
      .where(eq(P.reviewId, id));
    await runGoogleReviews(at("2026-12-20T13:00:00Z"), db, fake);
    expect(await pub(id)).toMatchObject({ status: "failed", nextAttemptAt: null });
  });
});

describe("actualités Google relues après l'envoi", () => {
  const NOW = at("2026-12-21T12:00:00Z");
  const addPost = async () =>
    (
      await db
        .insert(G)
        .values({
          organizationId: A.ctx.organizationId,
          establishmentId: est1,
          source: "manuel",
          generator: "humain",
          summary: "Menu de Noël",
          publicToken: crypto.randomUUID(),
          scheduledFor: at("2026-12-21T11:00:00Z"),
          status: "publie",
          googleName: `${LOC1}/localPosts/p1`,
          googleState: "PROCESSING",
          publishedAt: at("2026-12-21T11:30:00Z"),
          updatedAt: at("2026-12-21T11:30:00Z"),
        })
        .returning({ id: G.id })
    )[0]!.id;
  const post = async (id: string) => (await db.select().from(G).where(eq(G.id, id)))[0]!;

  it("en ligne, refusée ou retirée : l'état affiché est le vrai", async () => {
    const id = await addPost();
    postState = "LIVE";
    await recheckPublished(A.ctx.organizationId, NOW, db, fake);
    expect(await post(id)).toMatchObject({ status: "publie", googleState: "LIVE", searchUrl: "https://g.test/p" });
    const no = await addPost();
    postState = "REJECTED";
    // Alerte impossible à écrire : le refus n'est pas noté non plus, la relecture suivante prévient (C16-220).
    await db.execute(sql`alter table notifications add constraint panne_test check (kind <> 'avis_alerte') not valid`);
    try {
      await expect(recheckPublished(A.ctx.organizationId, NOW, db, fake)).rejects.toThrow();
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    expect((await post(no)).status).toBe("publie");
    expect((await recheckPublished(A.ctx.organizationId, NOW, db, fake)).rejected).toBe(1);
    expect(await post(no)).toMatchObject({ status: "echec", lastError: expect.stringMatching(/a refusé/) });
    expect(await notices(/Actualité refusée par Google/)).toHaveLength(1);
    const gone = await addPost();
    postState = 404;
    // La fiche ne répond plus du tout : l'actualité n'est pas dite retirée pour autant (C04-182).
    missing = LOC1;
    expect((await recheckPublished(A.ctx.organizationId, NOW, db, fake)).gone).toBe(0);
    expect(await post(gone)).toMatchObject({ status: "publie", googleState: "PROCESSING" });
    missing = null;
    await db
      .update(G)
      .set({ updatedAt: at("2026-12-21T11:30:00Z") })
      .where(eq(G.id, gone));
    expect((await recheckPublished(A.ctx.organizationId, NOW, db, fake)).gone).toBe(1);
    expect(await post(gone)).toMatchObject({ status: "publie", googleState: "DELETED" });
    expect(await recheckPublished(B.ctx.organizationId, NOW, db, fake)).toEqual({ checked: 0, rejected: 0, gone: 0 });
  });

  it("actualité de deux semaines corrigée en ligne, puis refusée par Google : relue et signalée (C16-327)", async () => {
    const id = await addPost();
    await db
      .update(G)
      .set({ publishedAt: at("2026-12-07T11:30:00Z"), googleState: "LIVE" })
      .where(eq(G.id, id));
    postState = "REJECTED";
    const before = (await notices(/Actualité refusée/)).length;
    // Jamais corrigée : hors des 7 jours, elle n'est plus relue.
    await recheckPublished(A.ctx.organizationId, NOW, db, fake);
    expect((await post(id)).status).toBe("publie");
    await db.insert(schema.auditLog).values({
      organizationId: A.ctx.organizationId,
      userId: A.userId,
      action: "google_post.correct",
      entityType: "google_post",
      entityId: id,
      createdAt: at("2026-12-21T11:40:00Z"),
    });
    await db
      .update(G)
      .set({ googleState: "PROCESSING", updatedAt: at("2026-12-21T11:40:00Z") })
      .where(eq(G.id, id));
    await recheckPublished(A.ctx.organizationId, NOW, db, fake);
    expect((await post(id)).status).toBe("echec");
    expect(await notices(/Actualité refusée/)).toHaveLength(before + 1);
  });

  it("fiche changée depuis : ses anciennes publications ne prennent pas la place des nouvelles", async () => {
    for (let i = 0; i < 20; i++)
      await db
        .update(G)
        .set({ googleName: `accounts/9/locations/99/localPosts/old${i}`, updatedAt: at("2026-12-21T11:00:00Z") })
        .where(eq(G.id, await addPost()));
    const fresh = await addPost();
    postState = "LIVE";
    expect((await recheckPublished(A.ctx.organizationId, NOW, db, fake)).checked).toBe(0);
    expect((await recheckPublished(A.ctx.organizationId, NOW, db, fake)).checked).toBe(1);
    expect((await post(fresh)).googleState).toBe("LIVE");
    // En ligne : relue une fois par jour pendant 7 jours, elle peut encore être refusée (tour 103).
    const later = (h: number) =>
      recheckPublished(A.ctx.organizationId, new Date(NOW.getTime() + h * 3_600_000), db, fake);
    postState = "REJECTED";
    await later(20);
    expect((await post(fresh)).status).toBe("publie");
    await later(25);
    await later(25);
    expect(await post(fresh)).toMatchObject({ status: "echec", googleState: "REJECTED" });
  });
});

describe("réponses abandonnées", () => {
  it("plus aucun essai, ou personne partie : les responsables l'apprennent toujours (C16-220, C16-222)", async () => {
    const { id, establishmentId } = await review("deux");
    const failed = async () =>
      (await notices(/Échec de publication d'une réponse/))
        .filter((n) => n.href!.endsWith(id))
        .map((n) => [n.href, n.body]);
    const guard = (add: boolean) =>
      db.execute(
        add
          ? sql`alter table notifications add constraint panne_test check (kind <> 'avis_alerte') not valid`
          : sql`alter table notifications drop constraint panne_test`,
      );
    // Refus définitif de Google pendant que l'alerte ne peut pas s'écrire : l'échec n'est pas noté sans elle.
    putRefused = true;
    await publishReply(A.ctx, id, "Merci pour cet avis !", at("2026-12-21T11:00:00Z"));
    await guard(true);
    await runGoogleReviews(at("2026-12-21T11:01:00Z"), db, fake).catch(() => null);
    await guard(false);
    expect((await pub(id)).status).toBe("publishing");
    putRefused = false;
    // Interrompue au dernier essai : dite aussi.
    await db
      .update(P)
      .set({ attempts: 99, updatedAt: at("2026-12-21T11:01:00Z") })
      .where(eq(P.reviewId, id));
    await runGoogleReviews(at("2026-12-21T12:00:00Z"), db, fake);
    await runGoogleReviews(at("2026-12-21T12:15:00Z"), db, fake);
    expect(await pub(id)).toMatchObject({ status: "failed", nextAttemptAt: null });
    expect(await failed()).toEqual([[`/reputation/${id}`, expect.stringMatching(/interrompue au dernier essai/)]]);
    // Demandée par une personne qui n'a plus accès : annulée, un seul message.
    const [gone] = await db
      .insert(schema.users)
      .values({ email: "parti-avis@exemple.test", displayName: "Parti", passwordHash: "x" })
      .returning();
    await db
      .update(P)
      .set({ status: "scheduled", attempts: 0, requestedBy: gone!.id, nextAttemptAt: at("2026-12-21T12:20:00Z") })
      .where(eq(P.reviewId, id));
    await runGoogleReviews(at("2026-12-21T12:21:00Z"), db, fake);
    await runGoogleReviews(at("2026-12-21T12:22:00Z"), db, fake);
    expect((await pub(id)).status).toBe("cancelled");
    // Paquet suivant de la même personne : le message d'avant est remplacé, un seul reste non lu.
    await db
      .update(schema.notifications)
      .set({ createdAt: sql`now() - interval '1 hour'` })
      .where(like(schema.notifications.title, "Réponses aux avis annulées%"));
    await db
      .update(P)
      .set({ status: "scheduled", nextAttemptAt: at("2026-12-21T13:20:00Z") })
      .where(eq(P.reviewId, id));
    await runGoogleReviews(at("2026-12-21T13:21:00Z"), db, fake);
    const all = await notices(/Réponses aux avis annulées/);
    expect(all).toHaveLength(2);
    const [n, ...others] = all.filter((x) => !x.readAt);
    expect(others).toHaveLength(0);
    expect(n!.href).toBe(`/reputation?e=${establishmentId}&f=a_repondre`);
  });
});

describe("Retirer sa réponse", () => {
  it("retirer de Google une réponse en ligne : seulement celle qui est affichée, sans réponse automatique derrière (tour 134)", async () => {
    const g = addReview(LOC1, "retrait", "2026-12-23T08:00:00Z");
    g.reply = { comment: "Merci, à bientôt.", updateTime: "2026-12-23T08:30:00Z", reviewReplyState: "APPROVED" };
    await runGoogleReviews(at("2026-12-23T09:20:00Z"), db, fake);
    const { id } = await review("retrait");
    const shown = "Merci, à bientôt.";
    const when = at("2026-12-23T10:00:00Z");
    const go = (ctx = A.ctx, text = shown) => removePublishedReply(ctx, id, text, when, db, fake);
    const deletes = () => calls.filter((c) => c.startsWith("DELETE") && c.includes("/retrait/")).length;
    await expect(go({ ...A.ctx, role: "viewer" })).rejects.toThrow(PermissionDeniedError);
    await expect(go(B.ctx)).rejects.toThrow(/introuvable/);
    await expect(go(A.ctx, "Un autre texte")).rejects.toThrow(/a changé/);
    // Changée chez Google depuis la dernière lecture : jamais retirée sans être relue.
    g.reply = { ...g.reply, comment: "Réécrite là-bas." };
    await expect(go()).rejects.toThrow(/a changé/);
    g.reply = { ...g.reply, comment: shown };
    // Modification prévue : elle repartirait après le retrait.
    await publishReply(A.ctx, id, "Merci beaucoup !", at("2026-12-23T09:59:00Z"), db, shown);
    await expect(go()).rejects.toThrow(/modification.*prévue/);
    await db.delete(P).where(eq(P.reviewId, id));
    expect(deletes()).toBe(0);
    await go();
    expect(deletes()).toBe(1);
    expect(g.reply).toBeUndefined();
    expect(await review("retrait")).toMatchObject({ replyText: null, repliedAt: null, replyOrigin: null });
    expect(await pub(id)).toMatchObject({ status: "cancelled", text: shown, lastError: REMOVED_BY_PERSON });
    expect(await audits("review.reply_withdrawn")).toHaveLength(1);
    await expect(go()).rejects.toThrow(/Aucune réponse en ligne/);
    // Les lectures suivantes ne remettent rien ; la personne peut publier de nouveau.
    const before = puts();
    await runGoogleReviews(at("2026-12-23T10:10:00Z"), db, fake);
    expect(puts()).toBe(before);
    expect(await pub(id)).toMatchObject({ status: "cancelled" });
    await publishReply(A.ctx, id, "Merci pour votre visite.", at("2026-12-23T10:20:00Z"));
    await runGoogleReviews(at("2026-12-23T10:21:00Z"), db, fake);
    expect((await review("retrait")).replyText).toBe("Merci pour votre visite.");
    // Retirée chez Google pendant ce temps : le geste aboutit quand même.
    delete g.reply;
    await removePublishedReply(A.ctx, id, "Merci pour votre visite.", at("2026-12-23T10:22:00Z"), db, fake);
    expect((await review("retrait")).replyText).toBeNull();
    store.set(
      LOC1,
      store.get(LOC1)!.filter((x) => x !== g),
    );
    await db.delete(V).where(eq(V.id, id));
  });
});
