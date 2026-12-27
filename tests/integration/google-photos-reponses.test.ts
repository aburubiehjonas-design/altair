/**
 * Photos et réponses en ligne (audit 360°, chantier 21, lot 2) : modifier une réponse déjà sur Google, lire les photos des
 * clients, ajouter ou retirer une photo de la fiche. Google n'est JAMAIS appelé : un faux Google (fetcher injecté) répond.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, ne } from "drizzle-orm";
import { createCanvas } from "@napi-rs/canvas";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { LISTING_PHOTO_GONE, LISTING_PHOTO_UNSURE } from "@/lib/google/listing-photos";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser } from "@/lib/services/core/auth";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { GOOGLE_ACCOUNT_PROVIDER, sealGoogleTokens } from "@/lib/services/account/google-account";
import { runGoogleReviews } from "@/lib/services/marketing/google-business";
import {
  listingPhotos,
  recheckListingPhotos,
  removePhotoFromListing,
  sendPhotoToListing,
} from "@/lib/services/marketing/google-listing-photos";
import { removedPhotos, setMediaArchived, uploadMedia } from "@/lib/services/marketing/media";
import { REPLY_CHANGED } from "@/lib/services/marketing/avis-auto-publication";
import { cancelScheduledReply, publishReply } from "@/lib/services/marketing/avis-auto-actions";
import { readReviewPhoto } from "@/lib/services/marketing/review-photos";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const LOC = "accounts/1/locations/10";
const C = schema.integrationConnections,
  L = schema.googleListingPhotos,
  P = schema.reviewPublications,
  V = schema.reviews;
type Reply = { comment: string; updateTime: string; reviewReplyState?: string };
const greview = {
  name: `${LOC}/reviews/un`,
  reviewId: "un",
  starRating: "FIVE",
  comment: "Très bon",
  createTime: "2026-12-20T09:00:00Z",
  updateTime: "2026-12-20T09:00:00Z",
  reviewReply: { comment: "Merci !", updateTime: "2026-12-20T09:30:00Z" } as Reply,
  reviewMediaItems: [
    { thumbnailUrl: "https://lh3.googleusercontent.com/p/abc=w400", thumbnailLabel: "Pizza" },
    { thumbnailUrl: "https://lh3.googleusercontent.com/p/film", videoUrl: "https://video.test/x" },
    { thumbnailUrl: "https://169.254.169.254/latest/meta-data" },
    { thumbnailUrl: "https://lh3.googleusercontent.com.evil.test/x" },
  ] as unknown[],
};
const calls: { line: string; body?: string; size?: number }[] = [];
/** Réponse donnée par Google à la création (dernière étape) de la photo de la fiche. */
let creation: 200 | 400 | 503 | "coupure" = 200;
let deletion = 200;
/** Réponse donnée à la relecture d'une photo, et de la fiche elle-même. */
let lecture = 200,
  fiche = 200;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  calls.push({ line: `${init.method} ${u.pathname}${u.search}`, body: init.body, size: init.bytes?.length });
  const path = u.pathname;
  if (path === `/v4/${LOC}/media:startUpload`) return res(200, { resourceName: "envoi/abc-1" });
  if (path === "/upload/v1/media/envoi/abc-1") return res(200, {});
  if (path === `/v4/${LOC}/media`) {
    if (creation === "coupure") throw new Error("réseau");
    return creation === 200 ? res(200, { name: `${LOC}/media/ph1` }) : res(creation, {});
  }
  if (path === `/v4/${LOC}/media/ph1`) return res(init.method === "GET" ? lecture : deletion, {});
  if (path === `/v4/${LOC}/reviews`) return res(fiche, { reviews: [greview], totalReviewCount: 1, averageRating: 5 });
  if (path === `/v4/${LOC}/reviews/un`) return res(200, greview);
  if (path === `/v4/${LOC}/reviews/un/reply`) {
    const { comment } = JSON.parse(init.body!) as { comment: string };
    greview.reviewReply = { comment, updateTime: new Date().toISOString(), reviewReplyState: "PENDING" };
    return res(200, greview.reviewReply);
  }
  return res(404, {});
};
const at = (iso: string) => new Date(iso);
const puts = () => calls.filter((c) => c.line.startsWith("PUT")).length;
const review = async () => (await db.select().from(V).where(eq(V.externalId, "un")))[0]!;
const pub = async () => (await db.select().from(P))[0]!;
const picture = (size: number) => {
  const c = createCanvas(size, size),
    g = c.getContext("2d"),
    d = g.createImageData(size, size);
  // Bruit : une image unie pèserait moins de 10 Ko.
  let seed = size;
  for (let i = 0; i < d.data.length; i++) {
    seed = (seed * 48271) % 2147483647;
    d.data[i] = i % 4 === 3 ? 255 : seed % 256;
  }
  g.putImageData(d, 0, 0);
  return c.encode("png").then((b) => new Uint8Array(b));
};
const plain = async () => {
  const c = createCanvas(300, 300);
  return new Uint8Array(await c.encode("png"));
};

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, photo: string;
beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Photos fiche", "owner", ["marketing"]);
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Photos SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans fiche" })).id;
  await db.insert(C).values([
    {
      organizationId: A.ctx.organizationId,
      establishmentId: null,
      provider: GOOGLE_ACCOUNT_PROVIDER,
      status: "connected",
      secretEnc: sealGoogleTokens({ accessToken: "ya29.x", refreshToken: "r", expiresAt: "2030-01-01T00:00:00Z" }),
      publicConfig: { connectedBy: A.userId, connectedAt: "2026-11-01T00:00:00Z", businessProfile: true },
    },
    {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: LOC, title: "Bistrot" },
    },
  ]);
  photo = (await uploadMedia(A.ctx, { bytes: await picture(400), title: "Pizza maison", establishmentId: est })).id;
  await runGoogleReviews(at("2026-12-20T10:00:00Z"), db, fake);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});
beforeEach(() => {
  calls.length = 0;
  creation = 200;
  deletion = 200;
});

describe("photos jointes aux avis", () => {
  const image = async () => new Response(await picture(260));
  it("seules les miniatures servies par Google sont gardées", async () => {
    expect((await review()).photos).toEqual([
      { url: "https://lh3.googleusercontent.com/p/abc=w400", label: "Pizza", video: false },
      { url: "https://lh3.googleusercontent.com/p/film", label: null, video: true },
    ]);
  });

  it("photo remplacée par le client, sans changer leur nombre : la nouvelle adresse est reprise", async () => {
    const first = greview.reviewMediaItems[0];
    for (const url of [
      "https://lh3.googleusercontent.com/p/neuve=w400",
      "https://lh3.googleusercontent.com/p/abc=w400",
    ]) {
      greview.reviewMediaItems[0] = { thumbnailUrl: url, thumbnailLabel: "Pizza" };
      await runGoogleReviews(at(url.includes("neuve") ? "2026-12-20T10:10:00Z" : "2026-12-20T10:20:00Z"), db, fake);
      expect((await review()).photos?.[0]?.url).toBe(url);
    }
    expect(greview.reviewMediaItems[0]).toEqual(first);
  });

  it("servies avec les droits de l'avis ; absente, trop lourde ou pas une image : rien", async () => {
    const { id } = await review();
    expect(await readReviewPhoto(A.ctx, id, 0, db, image)).toMatchObject({ mime: "image/png" });
    expect(await readReviewPhoto(A.ctx, id, 9, db, image)).toBeNull();
    expect(await readReviewPhoto(A.ctx, id, 0, db, async () => new Response("<html>"))).toBeNull();
    expect(await readReviewPhoto(A.ctx, id, 0, db, async () => new Response("", { status: 403 }))).toBeNull();
    expect(
      await readReviewPhoto(A.ctx, id, 0, db, async () => new Response(new Uint8Array(3 * 1024 * 1024 + 1))),
    ).toBeNull();
    expect(
      await readReviewPhoto(A.ctx, id, 0, db, async () => {
        throw new Error("réseau");
      }),
    ).toBeNull();
    await expect(readReviewPhoto(B.ctx, id, 0, db, image)).rejects.toThrow();
  });
});

describe("modifier une réponse déjà en ligne", () => {
  it("demande la réponse relue, refuse un texte identique ou périmé", async () => {
    const { id, replyText } = await review();
    expect(replyText).toBe("Merci !");
    await expect(publishReply(A.ctx, id, "Merci beaucoup !")).rejects.toThrow(/déjà une réponse/);
    await expect(publishReply(A.ctx, id, "Merci beaucoup !", at("2026-12-20T11:00:00Z"), db, "Autre")).rejects.toThrow(
      /déjà une réponse/,
    );
    await expect(publishReply(A.ctx, id, " Merci !", at("2026-12-20T11:00:00Z"), db, "Merci !")).rejects.toThrow(
      /déjà en ligne/,
    );
  });

  it("annulée : la réponse en ligne ne bouge pas", async () => {
    const { id } = await review();
    await publishReply(A.ctx, id, "Merci beaucoup !", at("2026-12-20T11:00:00Z"), db, "Merci !");
    await cancelScheduledReply(A.ctx, id);
    await runGoogleReviews(at("2026-12-20T11:01:00Z"), db, fake);
    expect(puts()).toBe(0);
    expect(await review()).toMatchObject({ replyText: "Merci !" });
  });

  it("remplace la réponse une seule fois", async () => {
    const { id } = await review();
    await publishReply(A.ctx, id, "Merci beaucoup !", at("2026-12-20T11:05:00Z"), db, "Merci !");
    await runGoogleReviews(at("2026-12-20T11:06:00Z"), db, fake);
    await runGoogleReviews(at("2026-12-20T11:07:00Z"), db, fake);
    expect(puts()).toBe(1);
    expect(await review()).toMatchObject({ replyText: "Merci beaucoup !", replyOrigin: "auto" });
    expect(await pub()).toMatchObject({ status: "published", replaces: null });
  });

  it("changée entre-temps sur Google : rien n'est écrasé, la version en ligne est reprise et signalée", async () => {
    const { id } = await review();
    await publishReply(A.ctx, id, "Troisième version", at("2026-12-20T11:10:00Z"), db, "Merci beaucoup !");
    greview.reviewReply = { comment: "Écrite sur Google", updateTime: "2030-01-01T00:00:00Z" };
    await runGoogleReviews(at("2026-12-20T11:11:00Z"), db, fake);
    expect(puts()).toBe(0);
    expect(await review()).toMatchObject({ replyText: "Écrite sur Google", replyOrigin: "google" });
    expect(await pub()).toMatchObject({ status: "skipped", lastError: REPLY_CHANGED, replaces: null });
    // La modification demandée par une personne n'est pas partie : elle est prévenue (C21-218).
    const told = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "avis_alerte"));
    expect(told).toMatchObject([{ body: expect.stringContaining(REPLY_CHANGED), href: `/reputation/${id}` }]);
  });

  it("essai interrompu juste après l'envoi : reconnu comme publié, sans second envoi", async () => {
    const { id } = await review();
    await publishReply(A.ctx, id, "Quatrième version", at("2026-12-20T11:20:00Z"), db, "Écrite sur Google");
    // Le texte est arrivé chez Google, mais ALTAIR s'est arrêté avant de l'enregistrer.
    greview.reviewReply = { comment: "Quatrième version", updateTime: "2026-12-20T11:20:30Z" };
    await runGoogleReviews(at("2026-12-20T11:21:00Z"), db, fake);
    expect(puts()).toBe(0);
    expect(await review()).toMatchObject({ replyText: "Quatrième version" });
    expect(await pub()).toMatchObject({ status: "published" });
  });
});

describe("photos de la fiche", () => {
  const send = (ctx = A.ctx, over: Partial<{ establishmentId: string; mediaId: string; category: string }> = {}) =>
    sendPhotoToListing(
      ctx,
      { establishmentId: est, mediaId: photo, category: "FOOD_AND_DRINK", ...over },
      at("2026-12-20T12:00:00Z"),
      db,
      fake,
    );
  const state = async (now = "2026-12-20T12:00:00Z") =>
    (await listingPhotos(A.ctx, est, at(now))).byMedia.get(photo) ?? null;

  it("droits, isolation, fiche reliée, catégorie, photo trop légère : rien ne part", async () => {
    await expect(send({ ...A.ctx, role: "viewer" })).rejects.toThrow(PermissionDeniedError);
    await expect(send(B.ctx)).rejects.toThrow();
    await expect(send(A.ctx, { establishmentId: other })).rejects.toThrow(/Reliez d'abord/);
    await expect(send(A.ctx, { category: "COVER" })).rejects.toThrow(/Choisissez/);
    await expect(send(A.ctx, { mediaId: "x" })).rejects.toThrow(/introuvable/);
    const light = await uploadMedia(A.ctx, { bytes: await plain(), title: "Unie", establishmentId: est });
    await expect(send(A.ctx, { mediaId: light.id })).rejects.toThrow(/trop petite/);
    expect(calls).toHaveLength(0);
    expect((await listingPhotos(A.ctx, other)).linked).toBe(false);
  });

  it("arrêt d'urgence : rien ne part", async () => {
    const S = schema.automationSettings;
    await db
      .insert(S)
      .values({ organizationId: A.ctx.organizationId, paused: true })
      .onConflictDoUpdate({ target: S.organizationId, set: { paused: true } });
    await expect(send()).rejects.toThrow(/Arrêt d'urgence/);
    await db.update(S).set({ paused: false }).where(eq(S.organizationId, A.ctx.organizationId));
    expect(calls).toHaveLength(0);
  });

  it("refus net : échec affiché, nouvel essai possible ; coupure à la dernière étape : doute signalé", async () => {
    creation = 400;
    await expect(send()).rejects.toThrow(/refusée par Google/);
    expect(await state()).toMatchObject({ state: "echec" });
    for (const c of ["coupure", 503] as const) {
      creation = c;
      await expect(send()).rejects.toThrow(LISTING_PHOTO_UNSURE);
      expect(await state()).toMatchObject({ state: "echec", error: LISTING_PHOTO_UNSURE });
    }
  });

  it("deux appuis en même temps : une seule photo, trois étapes officielles, puis retrait", async () => {
    const r = await Promise.allSettled([send(), send()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(calls.map((c) => c.line)).toEqual([
      `POST /v4/${LOC}/media:startUpload`,
      "POST /upload/v1/media/envoi/abc-1?upload_type=media",
      `POST /v4/${LOC}/media`,
    ]);
    expect(calls[1]!.size).toBeGreaterThan(10_240);
    expect(JSON.parse(calls[2]!.body!)).toEqual({
      mediaFormat: "PHOTO",
      locationAssociation: { category: "FOOD_AND_DRINK" },
      dataRef: { resourceName: "envoi/abc-1" },
    });
    expect(await state()).toMatchObject({ state: "envoyee", removable: true });
    await expect(send()).rejects.toThrow(/déjà sur votre fiche/);

    // « Ne plus utiliser » : la photo reste visible à l'écran tant qu'elle est en ligne, sinon plus rien ne permet de la retirer.
    const left = async () => (await listingPhotos(A.ctx, est, at("2026-12-20T12:05:00Z"))).leftOnline;
    expect(await left()).toEqual([]);
    await setMediaArchived(A.ctx, photo, true);
    expect(await left()).toEqual([{ id: photo, title: "Pizza maison", category: "FOOD_AND_DRINK", removable: true }]);

    const remove = (ctx = A.ctx) =>
      removePhotoFromListing(ctx, { establishmentId: est, mediaId: photo }, at("2026-12-20T12:10:00Z"), db, fake);
    await expect(remove(B.ctx)).rejects.toThrow();
    deletion = 503;
    await expect(remove()).rejects.toThrow(/ne répond pas/);
    expect(await state()).toMatchObject({ state: "envoyee" });
    deletion = 404; // déjà retirée directement sur Google
    await remove();
    expect(await state()).toBeNull();
    expect(await left()).toEqual([]);
    // Retirée par erreur : proposée à remettre, seulement chez soi (appli MARKETING, tour 22).
    expect(await removedPhotos(A.ctx, est)).toContainEqual({ id: photo, title: "Pizza maison" });
    await expect(removedPhotos(B.ctx, est)).rejects.toThrow();
    await setMediaArchived(A.ctx, photo, false);
    expect((await removedPhotos(A.ctx, est)).map((p) => p.id)).not.toContain(photo);
    await expect(remove()).rejects.toThrow(/pas été ajoutée/);
  });

  it("envoi interrompu : jamais « en cours » pour toujours, et tout est journalisé", async () => {
    await db.insert(L).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      mediaId: photo,
      locationName: LOC,
      category: "MENU",
      status: "envoi",
      updatedAt: at("2026-12-20T11:58:00Z"),
    });
    expect(await state()).toMatchObject({ state: "envoi" });
    await expect(send()).rejects.toThrow(/en cours d'envoi/);
    expect(await state("2026-12-20T12:09:00Z")).toMatchObject({ state: "echec", error: LISTING_PHOTO_UNSURE });
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "google_photo.send")),
      );
    expect(audits).toHaveLength(4);
  });

  it("relue après l'envoi : refusée par Google, elle est dite absente et peut repartir (tour 101)", async () => {
    await db.delete(L);
    creation = 200;
    await send();
    const recheck = (iso: string, org = A.ctx.organizationId) => recheckListingPhotos(org, at(iso), db, fake);
    expect(await recheck("2026-12-20T20:00:00Z")).toEqual({ checked: 0, gone: 0 });
    expect(await recheck("2026-12-21T12:00:00Z", B.ctx.organizationId)).toEqual({ checked: 0, gone: 0 });
    await db.update(L).set({ createdAt: at("2026-12-20T12:00:00Z") });
    expect(await recheck("2026-12-21T12:00:00Z")).toEqual({ checked: 1, gone: 0 });
    // Fiche illisible elle aussi : on ne conclut rien. Google en panne : pareil.
    lecture = 404;
    fiche = 404;
    expect(await recheck("2026-12-22T12:00:00Z")).toEqual({ checked: 1, gone: 0 });
    fiche = 200;
    lecture = 503;
    expect(await recheck("2026-12-23T12:00:00Z")).toEqual({ checked: 1, gone: 0 });
    expect(await state()).toMatchObject({ state: "envoyee" });
    lecture = 404;
    expect(await recheck("2026-12-24T12:00:00Z")).toEqual({ checked: 1, gone: 1 });
    expect(await state()).toMatchObject({ state: "echec", error: LISTING_PHOTO_GONE, removable: false });
    const N = schema.notifications;
    const told = () => db.select().from(N).where(eq(N.title, "Photo absente de votre fiche Google"));
    expect((await told()).length).toBeGreaterThan(0);
    expect(await recheck("2026-12-26T12:00:00Z")).toEqual({ checked: 0, gone: 0 });
    // Renvoyée, puis retirée à la main bien plus tard : une relecture par semaine, sans alerte.
    await send();
    const before = (await told()).length;
    await db.update(L).set({ createdAt: at("2026-12-01T12:00:00Z") });
    expect((await recheck("2026-12-23T12:00:00Z")).checked).toBe(0);
    expect(await recheck("2026-12-28T12:00:00Z")).toEqual({ checked: 1, gone: 1 });
    expect(await told()).toHaveLength(before);
    lecture = 200;
  });

  it("plusieurs photos refusées le même jour : une seule alerte, à la personne qui les a ajoutées aussi (C16-297)", async () => {
    await db.delete(L);
    await db.delete(schema.notifications);
    const org = A.ctx.organizationId;
    const adder = await createUser({
      email: "photos@test.local",
      displayName: "Marie Fictive",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId: adder, organizationId: org, role: "manager" });
    const M = schema.mediaAssets;
    const [model] = await db.select().from(M).where(eq(M.id, photo));
    const media = [photo];
    for (const n of [2, 3, 4, 5]) {
      const [m] = await db
        .insert(M)
        .values({ ...model!, id: undefined, title: `Photo ${n}`, sha256: String(n).repeat(64) })
        .returning({ id: M.id });
      media.push(m!.id);
    }
    for (const [i, mediaId] of media.entries())
      await db.insert(L).values({
        organizationId: org,
        establishmentId: est,
        mediaId,
        locationName: LOC,
        category: "MENU",
        status: "envoyee",
        googleName: `${LOC}/media/refusee${i}`,
        sentBy: adder,
        createdAt: at("2026-12-20T12:00:00Z"),
        updatedAt: at("2026-12-20T12:00:00Z"),
      });
    fiche = 200;
    expect(await recheckListingPhotos(org, at("2026-12-21T12:00:00Z"), db, fake)).toEqual({ checked: 5, gone: 5 });
    const N = schema.notifications;
    const all = () => db.select().from(N).where(eq(N.kind, "avis_alerte"));
    const rows = await all();
    expect(rows.map((r) => r.userId).sort()).toEqual([A.userId, adder].sort());
    expect(rows[0]!.title).toContain("5 photos absentes de votre fiche Google");
    expect(rows[0]!.body).toContain("et 2 autres : retirées ou refusées par Google");

    // Tant qu'une photo manque, l'alerte reste ; toutes renvoyées ou retirées de la photothèque, elle se règle seule.
    await settleSolvedAlerts();
    expect((await all()).every((r) => !r.readAt)).toBe(true);
    await db.update(L).set({ status: "envoyee", lastError: null }).where(ne(L.mediaId, photo));
    await settleSolvedAlerts();
    expect((await all()).every((r) => !r.readAt)).toBe(true);
    await db.update(M).set({ archivedAt: new Date() }).where(eq(M.id, photo));
    await settleSolvedAlerts();
    expect((await all()).every((r) => !!r.readAt)).toBe(true);
    await db.update(M).set({ archivedAt: null }).where(eq(M.id, photo));
  });
});
