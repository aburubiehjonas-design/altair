/**
 * « Répondre à tous les anciens avis » et règles de réponses simplifiées (v0.329, Jonas 11/12/2026) :
 * une réponse par note publiée telle quelle, sans aperçu, 40 par minute au plus, de 8 h à 22 h, jamais deux fois,
 * jamais par-dessus une réponse présente chez Google ; « Automatique » = nouveaux avis avec la réponse de leur note, sans délai.
 * Alertes 1 ★ / transmissions 2 ★ retirées par défaut. Google n'est JAMAIS appelé : faux Google injecté.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/account/google-account";
import { setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/marketing/google-business";
import { addReview } from "@/lib/services/marketing/reputation";
import { saveReplyTexts } from "@/lib/services/marketing/reputation-policy";
import {
  AUTOPUBLISH_CONFIRMATION,
  BULK_PER_MINUTE,
  oldReviewsState,
  publishDueReplies,
  replyToOldReviews,
  saveAutopublish,
} from "@/lib/services/marketing/review-autopublish";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";
delete process.env.ALTAIR_REVIEW_ALERTS;

const SCOPE = "https://www.googleapis.com/auth/business.manage";
const ACCESS = "ya29.access-token-SECRET";
const LOC10 = "accounts/1/locations/10";
type GReview = {
  name: string;
  reviewId: string;
  starRating: string;
  reviewer: { displayName: string };
  comment: string;
  createTime: string;
  updateTime: string;
  reviewReply?: { comment: string; updateTime: string };
};
const STAR = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE"];
const store: GReview[] = [];
const puts: { name: string; comment: string }[] = [];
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
    return res(200, { locations: [{ name: "locations/10", title: "Le Soleil (Google)" }] });
  const m = u.pathname.match(/^\/v4\/accounts\/1\/locations\/10\/reviews(?:\/([\w-]+))?(\/reply)?$/);
  if (m) {
    if (!m[1])
      return res(200, {
        reviews: [...store].sort((a, b) => b.updateTime.localeCompare(a.updateTime)),
        totalReviewCount: store.length,
      });
    const r = store.find((x) => x.reviewId === m[1]);
    if (!r) return res(404, {});
    if (!m[2]) return res(200, r);
    const comment = (JSON.parse(init.body!) as { comment: string }).comment;
    puts.push({ name: r.reviewId, comment });
    r.reviewReply = { comment, updateTime: new Date().toISOString() };
    return res(200, { comment, updateTime: r.reviewReply.updateTime, reviewReplyState: "PUBLISHED" });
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
function add(rating: number, at: Date, author = `Client${seq + 1} Test`, reply?: string) {
  const id = `old${++seq}`,
    t = at.toISOString();
  store.push({
    name: `${LOC10}/reviews/${id}`,
    reviewId: id,
    starRating: STAR[rating]!,
    reviewer: { displayName: author },
    comment: `Avis ${seq}`,
    createTime: t,
    updateTime: t,
    ...(reply ? { reviewReply: { comment: reply, updateTime: t } } : {}),
  });
  return id;
}
const T0 = new Date("2026-12-11T09:00:00Z"); // 10 h à Paris
const later = (min: number) => new Date(T0.getTime() + min * 60_000);
const P = schema.reviewPublications;
let A: Awaited<ReturnType<typeof makeTenant>>, est1: string, est2: string;
const TEXTS = {
  "5": "Merci {prenom} pour vos 5 étoiles !",
  "4": "Merci {prenom}, à bientôt à {etablissement}.",
  "3": "Merci pour votre retour {prenom}.",
  "2": "Désolés {prenom}, nous allons faire mieux.",
  "1": "Toutes nos excuses {prenom}.",
};

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Anciens");
  const co = await createCompany(A.ctx, { legalName: "Anciens SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans fiche" })).id;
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
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("règles de réponses simplifiées", () => {
  it("une réponse par note, publiée telle quelle ; le reste des réglages est conservé", async () => {
    await saveReplyTexts(A.ctx, est1, TEXTS);
    const [row] = await db
      .select()
      .from(schema.reputationPolicies)
      .where(eq(schema.reputationPolicies.establishmentId, est1));
    expect(row!.levels["5"]).toMatchObject({ action: "remercier", template: TEXTS["5"] });
    expect(row!.levels["1"]).toMatchObject({ action: "alerte", template: TEXTS["1"] });
    await expect(saveReplyTexts(A.ctx, est1, { "5": "Merci {nom}" })).rejects.toThrow(/Marqueur inconnu/);
    await expect(saveReplyTexts({ ...A.ctx, role: "viewer" }, est1, TEXTS)).rejects.toThrow(PermissionDeniedError);
    // Texte vidé : ALTAIR écrit la réponse ; l'action déjà choisie reste.
    await saveReplyTexts(A.ctx, est1, { "3": "" });
    const [r2] = await db
      .select()
      .from(schema.reputationPolicies)
      .where(eq(schema.reputationPolicies.establishmentId, est1));
    expect(r2!.levels["3"]).toMatchObject({ template: null });
    await saveReplyTexts(A.ctx, est1, { "3": TEXTS["3"] });
  });

  it("alertes 1 ★ et transmissions 2 ★ retirées : rien dans la cloche, avis non attribué", async () => {
    const today = "2026-12-11";
    const r = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: today, rating: 2, author: "Sans Alerte", text: null },
      today,
    );
    const [v] = await db.select().from(schema.reviews).where(eq(schema.reviews.id, r.id));
    expect(v).toMatchObject({ alertedAt: null, assignedTo: null });
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.organizationId, A.ctx.organizationId));
    expect(bell.filter((n) => n.kind === "avis_alerte" || n.kind === "avis_transmis")).toEqual([]);
    await db.delete(schema.reviews).where(eq(schema.reviews.id, r.id));
  });
});

describe("répondre à tous les anciens avis", () => {
  it("sans fiche Google ou sans droit : refusé", async () => {
    await expect(replyToOldReviews(A.ctx, est2, T0)).rejects.toThrow(/fiche Google/);
    await expect(replyToOldReviews({ ...A.ctx, role: "viewer" }, est1, T0)).rejects.toThrow(PermissionDeniedError);
  });

  it("tous les anciens avis sans réponse, 40 par minute, texte du porteur, jamais deux fois ni par-dessus Google", async () => {
    // 90 anciens avis sans réponse (dont un 1 ★ et un sans prénom), un déjà répondu chez Google.
    for (let i = 0; i < 88; i++) add(5, new Date(T0.getTime() - (i + 1) * 86_400_000));
    const one = add(1, new Date("2026-10-01T10:00:00Z"), "Paul Martin");
    add(4, new Date("2026-09-01T10:00:00Z"), "");
    add(5, new Date("2026-08-01T10:00:00Z"), "Déjà Répondu", "Merci déjà !");
    expect(await syncGoogleReviews(A.ctx, est1, T0, db, fake)).toMatchObject({ added: 91, scheduled: 0 });
    expect(await oldReviewsState(A.ctx, est1)).toMatchObject({ ready: true, unanswered: 90, pending: 0, published: 0 });

    const r = await replyToOldReviews(A.ctx, est1, T0);
    expect(r).toMatchObject({ scheduled: 90, blocked: 0, until: later(2) });
    const pubs = await db.select().from(P).where(isNotNull(P.requestedBy));
    expect(pubs).toHaveLength(90);
    expect(pubs.every((p) => p.requestedBy === A.ctx.userId)).toBe(true);
    expect(pubs.filter((p) => p.scheduledFor!.getTime() === T0.getTime())).toHaveLength(BULK_PER_MINUTE);
    const v1 = (await db.select().from(schema.reviews).where(eq(schema.reviews.externalId, one)))[0]!;
    expect(pubs.find((p) => p.reviewId === v1.id)!.text).toBe("Toutes nos excuses Paul.");
    expect(pubs.some((p) => p.text === "Merci, à bientôt à Le Soleil.")).toBe(true);
    // Deuxième appui : rien de nouveau.
    await expect(replyToOldReviews(A.ctx, est1, T0)).rejects.toThrow(/Aucun ancien avis/);

    // Publication : 40 à la première passe, puis 40, puis 10 ; publication automatique des nouveaux avis désactivée.
    expect(await publishDueReplies(A.ctx.organizationId, T0, db, fake)).toMatchObject({ published: 40 });
    expect(await oldReviewsState(A.ctx, est1)).toMatchObject({ unanswered: 0, pending: 50, published: 40 });
    expect(await publishDueReplies(A.ctx.organizationId, later(1), db, fake)).toMatchObject({ published: 40 });
    expect(await publishDueReplies(A.ctx.organizationId, later(2), db, fake)).toMatchObject({ published: 10 });
    expect(puts).toHaveLength(90);
    expect(new Set(puts.map((p) => p.name)).size).toBe(90);
    expect(puts.find((p) => p.name === one)!.comment).toBe("Toutes nos excuses Paul.");
    expect(await oldReviewsState(A.ctx, est1)).toMatchObject({ unanswered: 0, pending: 0, published: 90 });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "review.bulk_reply")),
      );
    expect(audit).toHaveLength(1);
  });

  it("hors 8 h – 22 h : attend le matin ; désactiver l'automatique n'annule pas une demande « anciens avis »", async () => {
    const id = add(3, new Date("2026-12-11T21:00:00Z"), "Nuit Calme");
    const night = new Date("2026-12-11T22:30:00Z"); // 23 h 30 à Paris
    await syncGoogleReviews(A.ctx, est1, night, db, fake);
    expect(await replyToOldReviews(A.ctx, est1, night)).toMatchObject({ scheduled: 1 });
    await saveAutopublish(
      A.ctx,
      est1,
      { levels: Object.fromEntries(["1", "2", "3", "4", "5"].map((k) => [k, { enabled: false, delayMinutes: 0 }])) },
      night,
    );
    expect(await publishDueReplies(A.ctx.organizationId, night, db, fake)).toMatchObject({
      outsideHours: true,
      published: 0,
    });
    expect(await publishDueReplies(A.ctx.organizationId, new Date("2026-12-12T07:05:00Z"), db, fake)).toMatchObject({
      published: 1,
    });
    expect(puts.at(-1)).toEqual({ name: id, comment: "Merci pour votre retour Nuit." });
  });

  it("Automatique : un nouvel avis reçoit la réponse de sa note sans délai", async () => {
    const on = new Date("2026-12-12T09:00:00Z");
    await saveAutopublish(
      A.ctx,
      est1,
      {
        levels: Object.fromEntries(["1", "2", "3", "4", "5"].map((k) => [k, { enabled: true, delayMinutes: 0 }])),
        confirmation: AUTOPUBLISH_CONFIRMATION,
      },
      on,
    );
    const id = add(5, new Date("2026-12-12T09:01:00Z"), "Léa Nouvelle");
    const t = new Date("2026-12-12T09:02:00Z");
    expect(await syncGoogleReviews(A.ctx, est1, t, db, fake)).toMatchObject({ added: 1, scheduled: 1 });
    expect(await publishDueReplies(A.ctx.organizationId, t, db, fake)).toMatchObject({ published: 1 });
    expect(puts.at(-1)).toEqual({ name: id, comment: "Merci Léa pour vos 5 étoiles !" });
  });
});
