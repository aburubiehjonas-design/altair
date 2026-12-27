/**
 * « Répondre à tous les anciens avis » et règles de réponses simplifiées (v0.329, Jonas 11/12/2026) :
 * une réponse par note publiée telle quelle, sans aperçu, 40 par minute au plus, de 8 h à 22 h, jamais deux fois,
 * jamais par-dessus une réponse présente chez Google ; « Automatique » = nouveaux avis avec la réponse de leur note, sans délai.
 * Alertes 1 ★ / transmissions 2 ★ retirées par défaut. Google n'est JAMAIS appelé : faux Google injecté.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, isNotNull, isNull, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  beginGoogleConnect,
  disconnectGoogleAccount,
  finishGoogleConnect,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { setEstablishmentLocation, syncGoogleReviews } from "@/lib/services/marketing/google-business";
import { addReview } from "@/lib/services/marketing/reputation";
import { saveReplyTexts } from "@/lib/services/marketing/reputation-policy";
import { AUTOPUBLISH_CONFIRMATION } from "@/lib/google/publishing";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { getAutopublish, saveAutopublish } from "@/lib/services/marketing/review-autopublish";
import {
  BULK_PER_MINUTE,
  brokenPublishedReplies,
  correctionProgress,
  correctPublishedReplies,
  oldReviewsPreview,
  oldReviewsState,
  replyToOldReviews,
} from "@/lib/services/marketing/avis-auto-anciens";
import { cancelScheduledReply, editScheduledReply } from "@/lib/services/marketing/avis-auto-actions";
import { publishDueReplies } from "@/lib/services/marketing/avis-auto-publication";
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
  A = await makeTenant("Anciens", "owner", ["marketing"]);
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
    // Le 1 ★ attend une personne (v0.611.4) : préparé, jamais publié seul.
    expect(r).toMatchObject({ scheduled: 89, blocked: 1, until: later(2) });
    const pubs = await db.select().from(P).where(isNotNull(P.requestedBy));
    expect(pubs).toHaveLength(90);
    expect(pubs.every((p) => p.requestedBy === A.ctx.userId)).toBe(true);
    expect(pubs.filter((p) => p.scheduledFor?.getTime() === T0.getTime())).toHaveLength(BULK_PER_MINUTE);
    const v1 = (await db.select().from(schema.reviews).where(eq(schema.reviews.externalId, one)))[0]!;
    expect(pubs.find((p) => p.reviewId === v1.id)).toMatchObject({
      text: "Toutes nos excuses Paul.",
      status: "blocked",
      lastError: expect.stringMatching(/1 ou 2 ★/),
    });
    expect(pubs.some((p) => p.text === "Merci, à bientôt au Soleil.")).toBe(true);
    // Deuxième appui : rien de nouveau.
    await expect(replyToOldReviews(A.ctx, est1, T0)).rejects.toThrow(/Aucun ancien avis/);

    // Publication : 40 à la première passe, puis 40, puis 10 ; publication automatique des nouveaux avis désactivée.
    expect(await publishDueReplies(A.ctx.organizationId, T0, db, fake)).toMatchObject({ published: 40 });
    expect(await oldReviewsState(A.ctx, est1)).toMatchObject({ unanswered: 0, pending: 49, published: 40, blocked: 1 });
    expect(await publishDueReplies(A.ctx.organizationId, later(1), db, fake)).toMatchObject({ published: 40 });
    expect(await publishDueReplies(A.ctx.organizationId, later(2), db, fake)).toMatchObject({ published: 9 });
    expect(puts).toHaveLength(89);
    expect(new Set(puts.map((p) => p.name)).size).toBe(89);
    expect(puts.find((p) => p.name === one)).toBeUndefined();
    expect(await oldReviewsState(A.ctx, est1)).toMatchObject({ unanswered: 0, pending: 0, published: 89 });
    // Envoi commencé entre la lecture et l'enregistrement : la personne est prévenue, rien n'est noté comme fait (C04-083).
    const R = schema.reviewPublications;
    for (const gesture of [
      () => editScheduledReply(A.ctx, v1.id, "Un texte qui arrive trop tard.", later(3)),
      () => cancelScheduledReply(A.ctx, v1.id, later(3)),
    ]) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("UPDATE review_publications SET status = 'publishing' WHERE review_id = $1", [v1.id]);
        const late = expect(gesture()).rejects.toThrow(/en train de partir ou déjà partie/);
        await new Promise((r) => setTimeout(r, 300));
        await client.query("COMMIT");
        await late;
      } finally {
        client.release();
      }
      await db.update(R).set({ status: "blocked" }).where(eq(R.reviewId, v1.id));
    }
    // La personne relit le 1 ★ et le publie.
    await editScheduledReply(A.ctx, v1.id, "Toutes nos excuses Paul, nous vous rappelons.", later(3));
    expect(await publishDueReplies(A.ctx.organizationId, later(3), db, fake)).toMatchObject({ published: 1 });
    expect(puts.find((p) => p.name === one)!.comment).toBe("Toutes nos excuses Paul, nous vous rappelons.");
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

  it("v0.698.0 : avis 1-2 ★ publiés tout seuls quand le porteur coche leur case ; sujet sensible toujours retenu", async () => {
    const on = new Date("2026-12-12T09:00:00Z");
    const lv = (oneOn: boolean) =>
      Object.fromEntries(
        ["1", "2", "3", "4", "5"].map((k) => [k, { enabled: k === "1" ? oneOn : false, delayMinutes: 0 }]),
      );
    await saveAutopublish(A.ctx, est1, { levels: lv(true), confirmation: AUTOPUBLISH_CONFIRMATION }, on);
    expect((await getAutopublish(A.ctx, est1)).levels["1"].enabled).toBe(true);
    const id = add(1, new Date("2026-12-12T09:01:00Z"), "Paul Déçu");
    const bill = add(1, new Date("2026-12-12T09:01:30Z"), "Marc Fâché");
    store.find((r) => r.reviewId === bill)!.comment = "Surfacturé sur l'addition, inadmissible";
    const two = add(2, new Date("2026-12-12T09:01:40Z"), "Zoé Moyenne");
    const t = new Date("2026-12-12T09:02:00Z");
    await syncGoogleReviews(A.ctx, est1, t, db, fake);
    expect(await publishDueReplies(A.ctx.organizationId, t, db, fake)).toMatchObject({ published: 1 });
    expect(puts.at(-1)).toEqual({ name: id, comment: "Toutes nos excuses Paul." });
    expect(puts.find((p) => p.name === bill)).toBeUndefined();
    // 2 ★ non coché : préparé, retenu pour relecture.
    expect(puts.find((p) => p.name === two)).toBeUndefined();
    const v2 = (await db.select().from(schema.reviews).where(eq(schema.reviews.externalId, two)))[0]!;
    expect((await db.select().from(P).where(eq(P.reviewId, v2.id)))[0]).toMatchObject({
      status: "blocked",
      lastError: expect.stringMatching(/1 ou 2 ★/),
    });
  });

  it("v0.611.4 : aperçu avant envoi ; les avis sensibles et 1-2 ★ attendent une personne, un avis anglais reçoit sa réponse en anglais", async () => {
    const en = add(3, new Date("2026-07-01T10:00:00Z"), "John Smith");
    store.find((r) => r.reviewId === en)!.comment = "The food was fine but the service was very slow and we waited";
    const bill = add(3, new Date("2026-07-02T10:00:00Z"), "Marc Petit");
    store.find((r) => r.reviewId === bill)!.comment = "Correct mais surfacturé sur l'addition, attention";
    const two = add(2, new Date("2026-07-03T10:00:00Z"), "Zoé Blanc");
    const fine = add(4, new Date("2026-07-04T10:00:00Z"), "Ana Lopez");
    // Lus comme modifiés récemment (la synchronisation reprend depuis la dernière modification vue).
    for (const id of [en, bill, two, fine]) store.find((r) => r.reviewId === id)!.updateTime = "2026-12-12T09:50:00Z";
    const t = new Date("2026-12-12T10:00:00Z");
    await syncGoogleReviews(A.ctx, est1, t, db, fake);
    const p = await oldReviewsPreview(A.ctx, est1);
    expect(p).toMatchObject({ total: 4, ready: 2, held: 2, anyRead: true });
    // Sans aucun avis lu, la page ne dit pas « tous vos avis ont une réponse » (C11-092).
    expect(await oldReviewsPreview(A.ctx, est2)).toMatchObject({ total: 0, anyRead: false });
    const why = (ext: string) =>
      p.items.find((i) => i.author === store.find((r) => r.reviewId === ext)!.reviewer.displayName)!.hold;
    expect(why(en)).toBeNull();
    expect(p.items.find((i) => i.author === "John Smith")!.reply).toMatch(/^Hello John,/);
    expect(why(bill)).toMatch(/facturation/);
    expect(why(two)).toMatch(/1 ou 2 ★/);
    expect(why(fine)).toBeNull();
    // Rien n'est publié par l'aperçu.
    expect(await oldReviewsState(A.ctx, est1)).toMatchObject({ unanswered: 4 });
  });

  it("v0.611.4 : modèle avec @[Prénom] ou une autre note refusé ; réponses publiées avec @[Prénom] corrigées sur Google", async () => {
    await expect(saveReplyTexts(A.ctx, est1, { ...TEXTS, "5": "Bonjour @[Prénom], merci !" })).rejects.toThrow(
      /@\[Prénom\]/,
    );
    await expect(saveReplyTexts(A.ctx, est1, { ...TEXTS, "2": "Merci de nous attribuer 3 étoiles." })).rejects.toThrow(
      /3 étoiles/,
    );
    // Réponse publiée avant la v0.611.4 avec le marqueur, lue sur Google.
    const bad = add(5, new Date("2026-06-01T10:00:00Z"), "Inès Roy", "Bonjour @[Prénom], merci pour votre visite !");
    store.find((r) => r.reviewId === bad)!.updateTime = "2026-12-12T10:50:00Z";
    const t = new Date("2026-12-12T11:00:00Z");
    await syncGoogleReviews(A.ctx, est1, t, db, fake);
    const list = await brokenPublishedReplies(A.ctx, est1);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ after: "Bonjour Inès, merci pour votre visite !", pending: false });
    await expect(correctPublishedReplies({ ...A.ctx, role: "viewer" }, est1, t)).rejects.toThrow(PermissionDeniedError);
    expect(await correctPublishedReplies(A.ctx, est1, t)).toMatchObject({ scheduled: 1 });
    expect(await publishDueReplies(A.ctx.organizationId, t, db, fake)).toMatchObject({ published: 1 });
    expect(puts.at(-1)).toEqual({ name: bad, comment: "Bonjour Inès, merci pour votre visite !" });
    const v = (await db.select().from(schema.reviews).where(eq(schema.reviews.externalId, bad)))[0]!;
    expect(v.replyText).toBe("Bonjour Inès, merci pour votre visite !");
    expect(await brokenPublishedReplies(A.ctx, est1)).toHaveLength(0);
    // Une réponse sans marqueur n'est jamais écrasée par une correction.
    await expect(correctPublishedReplies(A.ctx, est1, t)).rejects.toThrow(/Aucune réponse/);
  });

  it("v0.634.8 : un seul appui met TOUTES les réponses en file, 40 par minute de 8 h à 22 h, à la suite de la file", async () => {
    const ids = Array.from({ length: 45 }, (_, n) =>
      add(5, new Date(Date.UTC(2026, 4, 1 + (n % 28), 10)), `Client${n} Test`, "Bonjour @[Prénom], merci !"),
    );
    for (const id of ids) store.find((r) => r.reviewId === id)!.updateTime = "2026-12-13T20:50:00Z";
    // 21 h 59 à Paris (UTC+1) : 40 maintenant, les 5 autres le lendemain à 8 h.
    const t = new Date("2026-12-13T20:59:00Z");
    await syncGoogleReviews(A.ctx, est1, t, db, fake);
    const before = correctionProgress(await brokenPublishedReplies(A.ctx, est1));
    expect(before).toMatchObject({ total: 45, toSend: 45, queued: 0 });
    expect(await correctPublishedReplies(A.ctx, est1, t)).toMatchObject({ scheduled: 45 });
    const pubs = await db
      .select({ at: schema.reviewPublications.nextAttemptAt })
      .from(schema.reviewPublications)
      .where(eq(schema.reviewPublications.status, "scheduled"));
    const at = pubs.map((p) => p.at!.toISOString()).sort();
    expect(at.filter((x) => x === "2026-12-13T20:59:00.000Z")).toHaveLength(40);
    expect(at.filter((x) => x === "2026-12-14T07:00:00.000Z")).toHaveLength(5);
    const after = correctionProgress(await brokenPublishedReplies(A.ctx, est1));
    expect(after).toMatchObject({ toSend: 0, queued: 45 });
    expect(after.until!.toISOString()).toBe("2026-12-14T07:00:00.000Z");
    // Rien de plus à envoyer : un nouvel appui ne remet rien en file.
    await expect(correctPublishedReplies(A.ctx, est1, t)).rejects.toThrow(/Aucune réponse/);
  });
  it("v0.654.1 : un échec passager reste « en cours » ; une correction refusée affiche sa raison et n'est plus reproposée", async () => {
    // Suite du test précédent : 45 corrections en file. On simule ce que la publication a pu rencontrer chez Google.
    const rows = await db.select({ id: P.id }).from(P).where(eq(P.status, "scheduled")).orderBy(P.id);
    expect(rows.length).toBe(45);
    const [retry, gone, held, ...rest] = rows;
    await db
      .update(P)
      .set({ status: "failed", lastError: "Google indisponible.", nextAttemptAt: new Date("2026-12-14T08:00:00Z") })
      .where(eq(P.id, retry!.id));
    await db
      .update(P)
      .set({ status: "failed", lastError: "Avis introuvable sur Google (404).", nextAttemptAt: null })
      .where(eq(P.id, gone!.id));
    await db
      .update(P)
      .set({ status: "blocked", lastError: "Mot interdit dans la réponse.", nextAttemptAt: null })
      .where(eq(P.id, held!.id));
    const list = await brokenPublishedReplies(A.ctx, est1);
    expect(correctionProgress(list)).toMatchObject({ toSend: 0, queued: rest.length + 1, manual: 2 });
    expect(
      list
        .filter((b) => b.stuck)
        .map((b) => b.stuck)
        .sort(),
    ).toEqual(["Avis introuvable sur Google (404).", "Mot interdit dans la réponse."]);
    // Avant : ces réponses revenaient dans « Tout corriger » à chaque appui, sans jamais partir.
    await expect(correctPublishedReplies(A.ctx, est1, new Date("2026-12-14T09:00:00Z"))).rejects.toThrow(
      /Aucune réponse/,
    );
  });

  it("v0.654.3 : avis supprimé chez Google (404 alors que la fiche répond) : la réponse sort de la liste à corriger", async () => {
    const gid = add(5, new Date("2026-05-20T10:00:00Z"), "Zoé Partie", "Bonjour @[Prénom], merci !");
    store.find((r) => r.reviewId === gid)!.updateTime = "2026-12-14T09:50:00Z";
    const t = new Date("2026-12-14T10:00:00Z");
    await syncGoogleReviews(A.ctx, est1, t, db, fake);
    const [v] = await db
      .select({ id: schema.reviews.id })
      .from(schema.reviews)
      .where(eq(schema.reviews.externalId, gid));
    // Situation de production avant la v0.654.3 : correction arrêtée sur l'ancien message du 404.
    expect(await correctPublishedReplies(A.ctx, est1, t)).toMatchObject({ scheduled: 1 });
    await db
      .update(P)
      .set({
        status: "failed",
        lastError: "Établissement introuvable chez Google ou fiche non vérifiée.",
        nextAttemptAt: null,
      })
      .where(eq(P.reviewId, v!.id));
    const mine = () => brokenPublishedReplies(A.ctx, est1).then((l) => l.find((b) => b.reviewId === v!.id));
    // L'ancien 404 redevient « à envoyer » : un appui de plus fait le tri.
    expect(await mine()).toMatchObject({ stuck: null, pending: false });
    expect(await correctPublishedReplies(A.ctx, est1, t)).toMatchObject({ scheduled: 1 });
    // L'avis a été supprimé chez Google entre-temps.
    store.splice(
      store.findIndex((r) => r.reviewId === gid),
      1,
    );
    for (let i = 0; i < 4; i++)
      await publishDueReplies(A.ctx.organizationId, new Date(t.getTime() + i * 60_000), db, fake);
    const [pub] = await db.select().from(P).where(eq(P.reviewId, v!.id));
    expect(pub).toMatchObject({ status: "skipped", lastError: REVIEW_GONE, nextAttemptAt: null });
    expect(puts.some((x) => x.name === gid)).toBe(false);
    expect(await mine()).toBeUndefined();
  });

  it("fiche introuvable chez Google : les réponses attendent, une seule alerte, puis partent ; une panne n'abandonne rien", async () => {
    const t = new Date("2026-12-15T10:00:00Z");
    await db.delete(P);
    const ids = ["Ana Un", "Bob Deux", "Cléo Trois"].map((n) => add(5, new Date("2026-05-21T10:00:00Z"), n));
    for (const id of ids) store.find((r) => r.reviewId === id)!.updateTime = "2026-12-15T09:50:00Z";
    await syncGoogleReviews(A.ctx, est1, t, db, fake);
    const mine = await db.select().from(schema.reviews).where(inArray(schema.reviews.externalId, ids));
    await db.insert(P).values(
      mine.map((v) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est1,
        reviewId: v.id,
        rating: 5,
        text: `Merci ${v.author}, à bientôt !`,
        status: "scheduled",
        scheduledFor: t,
        nextAttemptAt: t,
        requestedBy: A.userId,
      })),
    );
    // L'avis répond 404, la fiche répond par une panne passagère, puis 404 elle aussi (fiche suspendue).
    const down =
      (listing: number): GoogleFetcher =>
      (url, init) =>
        /\/reviews/.test(url)
          ? Promise.resolve(res(/\/reviews\/./.test(new URL(url).pathname) ? 404 : listing, {}))
          : fake(url, init);
    const pubs = () => db.select().from(P);
    await publishDueReplies(A.ctx.organizationId, t, db, down(503));
    expect((await pubs()).every((p) => p.nextAttemptAt !== null)).toBe(true);
    await db.update(P).set({ status: "scheduled", nextAttemptAt: t, attempts: 0, lastError: null });
    const alerts = () =>
      db
        .select({ title: schema.notifications.title })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.organizationId, A.ctx.organizationId),
            like(schema.notifications.title, "%fiche Google introuvable"),
          ),
        );
    await publishDueReplies(A.ctx.organizationId, t, db, down(404));
    const waiting = await pubs();
    expect(waiting).toHaveLength(3);
    for (const p of waiting) {
      expect(p).toMatchObject({ attempts: 0, nextAttemptAt: new Date(t.getTime() + 3_600_000) });
      expect(p.lastError).toMatch(/^Fiche Google introuvable/);
    }
    await publishDueReplies(A.ctx.organizationId, new Date(t.getTime() + 3_600_000), db, down(404));
    expect(await alerts()).toEqual([{ title: "Réponses aux avis en attente : fiche Google introuvable" }]);
    // La fiche répond de nouveau : tout part.
    expect(await publishDueReplies(A.ctx.organizationId, new Date(t.getTime() + 7_200_000), db, fake)).toMatchObject({
      published: 3,
    });
  });

  it("second appui pendant l'envoi : à la suite de la file, jamais plus de 40 par minute", async () => {
    const t = new Date("2026-12-16T10:00:00Z");
    await db.delete(P);
    await db.update(schema.reviews).set({ replyText: "Merci", repliedAt: t }).where(isNull(schema.reviews.replyText));
    const more = async (n: number, first: string) => {
      for (let i = 0; i < n; i++) {
        const id = add(5, new Date(`2026-04-${first}T10:00:00Z`));
        store.find((r) => r.reviewId === id)!.updateTime = t.toISOString();
      }
      await syncGoogleReviews(A.ctx, est1, t, db, fake);
      return replyToOldReviews(A.ctx, est1, t);
    };
    expect(await more(BULK_PER_MINUTE + 1, "02")).toMatchObject({ until: new Date(t.getTime() + 60_000) });
    expect(await more(1, "03")).toMatchObject({ scheduled: 1, until: new Date(t.getTime() + 120_000) });
  });

  it("compte Google déconnecté pendant une lecture : les avis retirés ne reviennent pas (C12-017)", async () => {
    const lus = () =>
      db.$count(
        schema.reviews,
        and(eq(schema.reviews.organizationId, A.ctx.organizationId), isNotNull(schema.reviews.externalId)),
      );
    expect(await lus()).toBeGreaterThan(0);
    add(5, later(60 * 24 * 20));
    let coupe = false;
    const pendant: GoogleFetcher = async (url, init) => {
      const r = await fake(url, init);
      if (!coupe && url.includes("/reviews")) {
        coupe = true;
        await disconnectGoogleAccount(A.ctx, db, http);
      }
      return r;
    };
    await syncGoogleReviews(A.ctx, est1, later(60 * 24 * 20 + 5), db, pendant);
    expect(coupe).toBe(true);
    expect(await lus()).toBe(0);
  });
});
