import { GET as videoRoute } from "@/app/api/social/video/[token]/route";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveVisual } from "@/lib/services/marketing/studio";
import { marketingToday } from "@/lib/services/marketing/today";
import { addReview } from "@/lib/services/marketing/reputation";
import { AWAITING_ACCESS, refreshSocialStats, runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { SocialError } from "@/lib/services/marketing/social-commun";
import {
  approvePost,
  cancelPost,
  getPost,
  listPosts,
  pendingApprovalCount,
  retryPost,
  schedulePost,
  socialStats,
  updatePost,
  schedulePhotoPost,
  scheduleVideoPost,
} from "@/lib/services/marketing/social";
import {
  attachPostImage,
  postsNeedingImage,
  readPostImage,
  readPublicPostImage,
  socialPhotoLibrary,
} from "@/lib/services/marketing/social-images";
import {
  disconnectMeta,
  getMetaStatus,
  saveMetaConnection,
  beginMetaConnect,
  chooseMetaPage,
  finishMetaConnect,
  getFacebookPage,
  getInstagramProfile,
  metaBack,
} from "@/lib/services/marketing/social-connexion";
import {
  getSocialSettings,
  saveSocialSettings,
  changeSocialSettings,
  rememberSocialChoices,
} from "@/lib/services/marketing/social-reglages";
import { saveFacebookPage, syncFacebookHours } from "@/lib/services/marketing/social-page";
import { generateAutoPosts, saveSocialAuto, type SocialAutoInput } from "@/lib/services/marketing/social-auto";
import {
  VIDEO_PART_BYTES,
  finishVideoUpload,
  purgeSocialVideos,
  putVideoPart,
  readPublicVideo,
  startVideoUpload,
} from "@/lib/services/marketing/social-video";
import { inspectMp4 } from "@/lib/social/mp4";
import { tinyMp4 } from "../fixtures/mp4";
import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { addDaysIso, parisDay, parisInstant, pngSize } from "@/lib/social/rules";
import type { MetaFetcher } from "@/lib/social/meta";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; transport Meta fictif (ALTAIR_META_TRANSPORT=mock), aucune requête réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const TODAY = parisDay(new Date());
const NOW = parisInstant(TODAY, "09:00");
const TOKEN = "EAAB" + "x".repeat(60);

/** PNG minimal aux dimensions voulues (seul l'en-tête est lu). */
function png(w: number, h: number) {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}
const local = (d: Date) =>
  `${parisDay(d)}T${new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)}`;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Social", "owner", ["marketing"]);
  B = await makeTenant("Autre", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Social SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil Test", city: "Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

const AUTO: SocialAutoInput = {
  enabled: true,
  networks: ["instagram", "facebook"],
  mode: "weekdays",
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  perWeek: 7,
  time: "12:00",
  srcPhotos: true,
  srcClosures: true,
  srcBestSellers: false,
  srcSeasonal: true,
  srcReviews: false,
  requireApproval: true,
};

describe("réseaux sociaux : programmation manuelle", () => {
  let visual: string, post: string;
  it("programme un visuel complet, refuse story, visuel incomplet, date passée et légende trop longue", async () => {
    visual = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Tartare de bœuf", description: "Frites maison", price: "19,50" },
    });
    const story = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "story",
      content: { name: "Tartare", description: "Frites" },
    });
    const empty = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "evenement",
      format: "carre",
      content: { title: "Soirée jazz" },
    });
    const at = local(new Date(NOW.getTime() + 3 * 3_600_000));
    await expect(
      schedulePost(A.ctx, { visualId: story, networks: ["instagram"], caption: "Bonjour", scheduledAt: at }, NOW),
    ).rejects.toThrow(/ne se publie pas dans le fil/);
    await expect(
      schedulePost(A.ctx, { visualId: empty, networks: ["instagram"], caption: "Bonjour", scheduledAt: at }, NOW),
    ).rejects.toThrow(/Visuel incomplet/);
    await expect(
      schedulePost(A.ctx, { visualId: visual, networks: [], caption: "Bonjour", scheduledAt: at }, NOW),
    ).rejects.toThrow(/au moins un réseau/);
    await expect(
      schedulePost(
        A.ctx,
        { visualId: visual, networks: ["instagram"], caption: "x".repeat(2201), scheduledAt: at },
        NOW,
      ),
    ).rejects.toThrow(/trop longue/);
    await expect(
      schedulePost(
        A.ctx,
        {
          visualId: visual,
          networks: ["instagram"],
          caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "),
          scheduledAt: at,
        },
        NOW,
      ),
    ).rejects.toThrow(/30 hashtags/);
    await expect(
      schedulePost(
        A.ctx,
        {
          visualId: visual,
          networks: ["instagram"],
          caption: "Bonjour",
          scheduledAt: local(new Date(NOW.getTime() - 3_600_000)),
        },
        NOW,
      ),
    ).rejects.toThrow(/passée/);
    await expect(
      schedulePost(
        as("viewer"),
        { visualId: visual, networks: ["instagram"], caption: "Bonjour", scheduledAt: at },
        NOW,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      schedulePost(B.ctx, { visualId: visual, networks: ["instagram"], caption: "Bonjour", scheduledAt: at }, NOW),
    ).rejects.toThrow(SocialError);
    post = await schedulePost(
      A.ctx,
      {
        visualId: visual,
        networks: ["instagram", "facebook", "instagram"],
        caption: "Notre tartare 🍽️",
        scheduledAt: at,
      },
      NOW,
    );
    const p = await getPost(as("viewer"), post);
    expect(p).toMatchObject({
      status: "planifie",
      source: "manuel",
      networks: ["instagram", "facebook"],
      imageFormat: "carre",
      hasImage: true,
      visual: { id: visual },
    });
    expect(p.scheduledAt.toISOString()).toBe(new Date(NOW.getTime() + 3 * 3_600_000).toISOString());
    const cal = await listPosts(A.ctx, [est], TODAY, TODAY);
    expect(cal.map((r) => r.id)).toEqual([post]);
    expect(cal[0]).toMatchObject({ day: TODAY, time: "12:00", visualTitle: "Tartare de bœuf" });
    await expect(listPosts(B.ctx, [est], TODAY, TODAY)).rejects.toThrow(PermissionDeniedError);
  });

  it("image dessinée par le serveur dès la programmation, aux dimensions exactes du format", async () => {
    const img = await readPostImage(A.ctx, post);
    expect(img.mime).toBe("image/png");
    expect(pngSize(new Uint8Array(img.data))).toEqual({ w: 1080, h: 1080 });
    expect(img.data.length).toBeGreaterThan(5_000); // une vraie image dessinée, pas un PNG vide
  });

  it("recours du navigateur : PNG à la taille exacte du format, jamais servi avant la validation", async () => {
    const [orig] = await db
      .select({ image: schema.socialPosts.image })
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.id, post));
    await db.update(schema.socialPosts).set({ image: null, imageMime: null }).where(eq(schema.socialPosts.id, post));
    expect((await postsNeedingImage(A.ctx, [est])).map((r) => r.id)).toContain(post);
    await expect(attachPostImage(A.ctx, post, png(1080, 1350))).rejects.toThrow(/1080×1080 attendu/);
    await expect(attachPostImage(A.ctx, post, new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))).rejects.toThrow(/PNG/);
    await expect(attachPostImage(as("viewer"), post, png(1080, 1080))).rejects.toThrow(PermissionDeniedError);
    await attachPostImage(A.ctx, post, png(1080, 1080));
    expect((await postsNeedingImage(A.ctx, [est])).map((r) => r.id)).not.toContain(post);
    const [row] = await db
      .select({ token: schema.socialPosts.publicToken })
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.id, post));
    // PNG tronqué : jamais décodé (le décodeur natif planterait le serveur), donc pas servi.
    expect(await readPublicPostImage(row!.token)).toBeNull();
    await db
      .update(schema.socialPosts)
      .set({ image: orig!.image, imageMime: "image/png" })
      .where(eq(schema.socialPosts.id, post));
    // Meta n'accepte que le JPEG : l'image PNG est convertie à la volée.
    const pub = await readPublicPostImage(row!.token);
    expect(pub?.mime).toBe("image/jpeg");
    expect([pub!.data[0], pub!.data[1]]).toEqual([0xff, 0xd8]);
    expect(await readPublicPostImage(row!.token, 2)).toBeNull();
    expect(await readPublicPostImage("x".repeat(32))).toBeNull();
    await db.update(schema.socialPosts).set({ status: "a_valider" }).where(eq(schema.socialPosts.id, post));
    expect(await readPublicPostImage(row!.token)).toBeNull();
    await db.update(schema.socialPosts).set({ status: "planifie" }).where(eq(schema.socialPosts.id, post));
  });

  it("modification, annulation et droits", async () => {
    await updatePost(
      A.ctx,
      post,
      {
        networks: ["facebook"],
        caption: "Nouvelle légende",
        scheduledAt: local(new Date(NOW.getTime() + 4 * 3_600_000)),
      },
      NOW,
    );
    expect(await getPost(A.ctx, post)).toMatchObject({ networks: ["facebook"], caption: "Nouvelle légende" });
    await updatePost(
      A.ctx,
      post,
      {
        networks: ["instagram", "facebook"],
        caption: "Notre tartare 🍽️",
        scheduledAt: local(new Date(NOW.getTime() + 3 * 3_600_000)),
      },
      NOW,
    );
    await expect(approvePost(A.ctx, post)).rejects.toThrow(/est déjà validée et programmée/);
    await expect(cancelPost(as("viewer"), post)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("réseaux sociaux : publication sans accès Meta puis avec accès vérifié", () => {
  it("sans connexion : rien n'est publié, la publication reste planifiée « en attente d'accès »", async () => {
    expect((await getMetaStatus(A.ctx, est)).state).toBe("awaiting");
    const later = new Date(NOW.getTime() + 5 * 3_600_000);
    const r = await runSocialPublisher(later, "https://altair.test");
    expect(r).toMatchObject({ published: 0, waiting: 1 });
    const [p] = await listPosts(A.ctx, [est], TODAY, TODAY);
    expect(p).toMatchObject({ status: "planifie", attempts: 0, lastError: AWAITING_ACCESS, publishedAt: null });
  });

  it("connexion Meta : jeton vérifié, publication sur les deux réseaux, statistiques en Figures", async () => {
    await expect(saveMetaConnection(as("manager"), est, TOKEN, "123456789")).rejects.toThrow(PermissionDeniedError);
    await expect(saveMetaConnection(A.ctx, est, "court", "123456789")).rejects.toThrow(/Jeton Meta invalide/);
    await expect(saveMetaConnection(A.ctx, est, TOKEN, "page")).rejects.toThrow(/page Facebook invalide/);
    expect(await saveMetaConnection(A.ctx, est, TOKEN, "123456789")).toEqual({ ok: true, error: null });
    const st = await getMetaStatus(as("viewer"), est);
    expect(st).toMatchObject({
      state: "connected",
      pageName: "Page de test",
      igUsername: "altair_test",
      hasInstagram: true,
      tokenHint: TOKEN.slice(-4),
    });
    expect(JSON.stringify(st)).not.toContain(TOKEN);

    const later = new Date(NOW.getTime() + 5 * 3_600_000);
    expect(await runSocialPublisher(later, null)).toMatchObject({ published: 0, waiting: 1 });
    const r = await runSocialPublisher(later, "https://altair.test");
    expect(r).toMatchObject({ published: 1 });
    const [p] = await listPosts(A.ctx, [est], TODAY, TODAY);
    expect(p).toMatchObject({ status: "publie", attempts: 1, lastError: null });
    expect(Object.keys(p!.external).sort()).toEqual(["facebook", "instagram"]);
    expect(p!.external.instagram!.permalink).toMatch(/^https:\/\/www\.instagram\.com\//);
    // Une publication publiée n'est plus modifiable ni republiée.
    expect((await runSocialPublisher(later, "https://altair.test")).published).toBe(0);
    await expect(cancelPost(A.ctx, p!.id)).rejects.toThrow(/est déjà publiée/);

    const before = await socialStats(A.ctx, [est], TODAY, TODAY, "all", later);
    expect(before.figures.find((f) => f.key === "social.reach")).toMatchObject({ value: null, status: "missing" });
    expect(await refreshSocialStats(later)).toBe(1);
    expect(await refreshSocialStats(new Date(later.getTime() + 3_600_000))).toBe(0); // pas avant 6 heures
    const all = await socialStats(A.ctx, [est], TODAY, TODAY, "all", later);
    expect(all.figures.find((f) => f.key === "social.reach")).toMatchObject({
      value: "200",
      status: "real_unvalidated",
      unit: "count",
    });
    expect(all.figures.find((f) => f.key === "social.likes")?.value).toBe("23");
    // Tour 92 : introuvable chez Meta, la publication le dit ; relue plus tard, la marque s'en va.
    const partie: MetaFetcher = async () => ({
      status: 400,
      text: async () => JSON.stringify({ error: { code: 100, error_subcode: 33, message: "does not exist" } }),
    });
    const marques = async () =>
      (await db.select({ x: schema.socialPosts.external }).from(schema.socialPosts)).flatMap(({ x }) =>
        Object.values(x).filter((e) => e.retiree),
      );
    const [une] = await db
      .select()
      .from(schema.socialPosts)
      .where(and(eq(schema.socialPosts.establishmentId, est), eq(schema.socialPosts.status, "publie")));
    const { id: _id, sourceKey: _cle, ...copie } = une!;
    const [story] = await db
      .insert(schema.socialPosts)
      .values({ ...copie, kind: "story", publicToken: "s".repeat(32), statsAt: null })
      .returning({ id: schema.socialPosts.id });
    await refreshSocialStats(new Date(later.getTime() + 7 * 3_600_000), db, partie);
    // Une story disparaît d'elle-même après 24 h : elle n'est pas dite « retirée ».
    const [vue] = await db
      .select({ x: schema.socialPosts.external })
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.id, story!.id));
    expect(Object.values(vue!.x).some((e) => e.retiree)).toBe(false);
    await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, story!.id));
    expect((await marques()).length).toBeGreaterThan(0);
    expect((await marques()).every((e) => e.id)).toBe(true);
    const apres = await socialStats(A.ctx, [est], TODAY, TODAY, "all", later);
    // Rien n'a été relu ce coup-ci : le chiffre garde l'heure de sa vraie lecture (C04-407).
    expect(apres.figures.find((f) => f.key === "social.likes")).toMatchObject({
      value: "23",
      lastSyncAt: later.toISOString(),
    });
    await refreshSocialStats(new Date(later.getTime() + 14 * 3_600_000));
    expect(await marques()).toHaveLength(0);
    const fb = await socialStats(A.ctx, [est], TODAY, TODAY, "facebook", later);
    expect(fb.figures.find((f) => f.key === "social.saved")).toMatchObject({ value: null, status: "missing" });
  });

  it("erreur Meta : essais de plus en plus espacés, échec après 4 essais, puis nouvel essai manuel", async () => {
    const v = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Burger", description: "Maison" },
    });
    const id = await schedulePost(
      A.ctx,
      {
        visualId: v,
        networks: ["instagram"],
        caption: "Burger",
        scheduledAt: local(new Date(NOW.getTime() + 3_600_000)),
      },
      NOW,
    );
    await attachPostImage(A.ctx, id, png(1080, 1080));
    const down: MetaFetcher = async () => ({
      status: 503,
      text: async () => JSON.stringify({ error: { message: "Service indisponible" } }),
    });
    const t = new Date(NOW.getTime() + 2 * 3_600_000);
    await runSocialPublisher(t, "https://altair.test", db, down);
    expect(await getPost(A.ctx, id)).toMatchObject({ status: "planifie", attempts: 1 });
    // Tour 86 : une panne d'une heure ne fait plus échouer la publication en 30 minutes.
    const passe = async (minutes: number) => {
      await db
        .update(schema.socialPosts)
        .set({ updatedAt: new Date(t.getTime() - minutes * 60_000) })
        .where(eq(schema.socialPosts.id, id));
      await runSocialPublisher(t, "https://altair.test", db, down);
      return getPost(A.ctx, id);
    };
    expect(await passe(5)).toMatchObject({ status: "planifie", attempts: 1 });
    expect(await passe(15)).toMatchObject({ status: "planifie", attempts: 2 });
    expect(await passe(15)).toMatchObject({ status: "planifie", attempts: 2 });
    expect(await passe(30)).toMatchObject({ status: "planifie", attempts: 3 });
    expect(await passe(45)).toMatchObject({ status: "planifie", attempts: 3 });
    const failed = await passe(60);
    expect(failed).toMatchObject({ status: "echec", attempts: 4 });
    expect(failed.lastError).toMatch(/Service indisponible/);
    await retryPost(A.ctx, id);
    expect(await getPost(A.ctx, id)).toMatchObject({ status: "planifie", attempts: 0, lastError: null });
    await cancelPost(A.ctx, id);
    expect((await getPost(A.ctx, id)).status).toBe("annule");
  });

  it("Meta ne répond pas à la mise en ligne : pas de second envoi automatique, l'équipe est prévenue", async () => {
    const v = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Tarte", description: "Maison" },
    });
    const at = new Date(NOW.getTime() + 3_600_000);
    const id = await schedulePost(
      A.ctx,
      { visualId: v, networks: ["instagram", "facebook"], caption: "Tarte", scheduledAt: local(at) },
      NOW,
    );
    await attachPostImage(A.ctx, id, png(1080, 1080));
    const live: string[] = [];
    const lost: MetaFetcher = async (url, init) => {
      const path = new URL(url).pathname;
      const reply = (body: unknown) => ({ status: 200, text: async () => JSON.stringify(body) });
      if (init.method === "GET") return reply({ status_code: "FINISHED", permalink: "https://www.instagram.com/p/x" });
      if (path.endsWith("/media")) return reply({ id: "11112222" });
      live.push(path.split("/").pop()!);
      if (path.endsWith("/media_publish")) return reply({ id: "33334444" });
      throw new Error("délai dépassé");
    };
    const t = new Date(NOW.getTime() + 2 * 3_600_000);
    await runSocialPublisher(t, "https://altair.test", db, lost);
    await runSocialPublisher(t, "https://altair.test", db, lost);
    expect(live).toEqual(["media_publish", "photos"]);
    const p = await getPost(A.ctx, id);
    expect(p).toMatchObject({ status: "partiel", attempts: 1 });
    // Statistiques : comptée seulement sur le réseau où elle est parue (C04-195).
    const paru = Object.keys(p.external).filter((n) => n === "instagram" || n === "facebook");
    expect(paru).toHaveLength(1);
    const absent = paru[0] === "instagram" ? "facebook" : "instagram";
    const jour = [parisDay(p.scheduledAt), parisDay(p.scheduledAt)] as const;
    const st = await socialStats(A.ctx, [est], ...jour, "all");
    expect(st.posts.find((x) => x.id === id)?.networks).toEqual(paru);
    expect((await socialStats(A.ctx, [est], ...jour, absent)).posts.some((x) => x.id === id)).toBe(false);
    expect(p.lastError).toMatch(/peut-être déjà en ligne/);
    const told = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "social_echec"));
    expect(told.filter((x) => x.href === `/reseaux-sociaux/${id}`).length).toBeGreaterThan(0);

    // Audit 360° (C04-003) : une publication parue sur un seul réseau se reprend, sans republier l'autre.
    await expect(retryPost(as("viewer"), id)).rejects.toBeInstanceOf(PermissionDeniedError);
    await retryPost(A.ctx, id);
    // Abandonner le réseau manquant : la publication reste « en partie », car elle est visible sur Instagram.
    await cancelPost(A.ctx, id);
    expect((await getPost(A.ctx, id)).status).toBe("partiel");
    await retryPost(A.ctx, id);
    live.length = 0;
    const back: MetaFetcher = async (url, init) =>
      init.method === "GET"
        ? { status: 200, text: async () => JSON.stringify({ permalink_url: "https://www.facebook.com/x" }) }
        : (live.push(new URL(url).pathname.split("/").pop()!),
          { status: 200, text: async () => JSON.stringify({ id: "55556666", post_id: "1_2" }) });
    await runSocialPublisher(t, "https://altair.test", db, back);
    expect(live).not.toContain("media_publish");
    expect(live).toContain("photos");
    expect((await getPost(A.ctx, id)).status).toBe("publie");
  });

  it("déconnexion : jeton effacé, retour en attente d'accès", async () => {
    await disconnectMeta(A.ctx, est);
    expect((await getMetaStatus(A.ctx, est)).state).toBe("awaiting");
  });
});

describe("réseaux sociaux : génération automatique", () => {
  it("rien tant que les règles sont désactivées ; réglages validés et tracés", async () => {
    expect(await getSocialSettings(A.ctx, est)).toMatchObject({
      configured: false,
      autoMenu: false,
      requireApproval: true,
    });
    expect(await generateAutoPosts(NOW)).toBe(0);
    await expect(
      saveSocialSettings(A.ctx, est, {
        networks: [],
        requireApproval: true,
        autoMenu: true,
        menuTime: "11:00",
        autoEvents: true,
        eventTime: "18:00",
        closureDaysBefore: 3,
        autoReviews: true,
        reviewMinRating: 5,
        reviewTime: "17:30",
      }),
    ).rejects.toThrow(/au moins un réseau/);
    await expect(
      saveSocialSettings(A.ctx, est, {
        networks: ["instagram"],
        requireApproval: true,
        autoMenu: true,
        menuTime: "25:00",
        autoEvents: true,
        eventTime: "18:00",
        closureDaysBefore: 3,
        autoReviews: true,
        reviewMinRating: 5,
        reviewTime: "17:30",
      }),
    ).rejects.toThrow(/heure invalide/);
    await expect(
      saveSocialSettings(as("viewer"), est, {
        networks: ["instagram"],
        requireApproval: true,
        autoMenu: true,
        menuTime: "11:00",
        autoEvents: true,
        eventTime: "18:00",
        closureDaysBefore: 3,
        autoReviews: true,
        reviewMinRating: 5,
        reviewTime: "17:30",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await saveSocialSettings(A.ctx, est, {
      networks: ["instagram", "facebook"],
      requireApproval: true,
      autoMenu: true,
      menuTime: "11:00",
      autoEvents: true,
      eventTime: "18:00",
      closureDaysBefore: 3,
      autoReviews: true,
      reviewMinRating: 5,
      reviewTime: "17:30",
      hashtags: "#bistrot, paris",
    });
    expect(await getSocialSettings(A.ctx, est)).toMatchObject({
      configured: true,
      autoMenu: true,
      hashtags: "#bistrot, paris",
    });
  });

  it("menu du jour, événement, fermeture et bel avis ne sont plus préparés seuls, même cochés en base (v0.582)", async () => {
    const menu = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "menu_du_jour",
      format: "portrait",
      content: { heading: "Menu du jour", items: [{ label: "Plat", name: "Blanquette", price: "16" }], offers: [] },
    });
    const event = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "evenement",
      format: "carre",
      content: { title: "Soirée jazz", when: "Vendredi 20 h" },
    });
    const S = schema.studioVisuals;
    await db
      .update(S)
      .set({ updatedAt: new Date(NOW.getTime() - 3_600_000) })
      .where(eq(S.organizationId, A.org.id));
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: addDaysIso(TODAY, 2),
      closed: true,
      note: "Inventaire annuel",
      createdBy: A.userId,
    });
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: addDaysIso(TODAY, 20),
      closed: true,
      createdBy: A.userId,
    });
    await addReview(
      A.ctx,
      {
        establishmentId: est,
        source: "google",
        reviewedOn: TODAY,
        rating: 5,
        author: "Marie Dupont",
        text: "Un accueil formidable et une blanquette délicieuse.",
      },
      TODAY,
    );
    await addReview(
      A.ctx,
      {
        establishmentId: est,
        source: "google",
        reviewedOn: TODAY,
        rating: 5,
        author: "Jean Martin",
        text: "Parfait, on reviendra avec plaisir !",
      },
      TODAY,
    );
    await addReview(
      A.ctx,
      {
        establishmentId: est,
        source: "google",
        reviewedOn: TODAY,
        rating: 4,
        author: "Paul",
        text: "Très bien dans l'ensemble, service un peu lent.",
      },
      TODAY,
    );
    await addReview(
      A.ctx,
      { establishmentId: est, source: "google", reviewedOn: TODAY, rating: 5, author: "Luc", text: "Top" },
      TODAY,
    );
    await db
      .update(schema.reviews)
      .set({ createdAt: new Date(NOW.getTime() - 3_600_000) })
      .where(eq(schema.reviews.organizationId, A.org.id));

    // Bloc « Automatique » retiré (Jonas, 18/12) : seules les photos de « Publier seul » partent encore seules.
    expect(await generateAutoPosts(NOW)).toBe(0);
    const auto = (await listPosts(A.ctx, [est], TODAY, addDaysIso(TODAY, 30))).filter((p) => p.source !== "manuel");
    expect(auto).toEqual([]);
    expect(await pendingApprovalCount(A.ctx, [est])).toBe(0);
    expect(menu).toBeTruthy();
    expect(event).toBeTruthy();
  });
});

describe("Instagram et Facebook (v0.449) : connexion en un clic, photothèque, carrousel, story, page", () => {
  const ENV = {
    META_APP_ID: process.env.META_APP_ID,
    META_APP_SECRET: process.env.META_APP_SECRET,
    APP_URL: process.env.APP_URL,
  };
  const photos: string[] = [];
  beforeAll(async () => {
    Object.assign(process.env, {
      META_APP_ID: "1234567890",
      META_APP_SECRET: "a".repeat(32),
      APP_URL: "https://altair.test",
    });
    // 4 vraies photos JPEG dans la photothèque + une photo de produit (jamais proposée).
    for (const [i, title] of [
      "Tartare de bœuf",
      "Salle du soir",
      "Tarte aux pommes",
      "Terrasse",
      "Beurre doux",
    ].entries()) {
      const c = createCanvas(1600, 1200);
      const g = c.getContext("2d");
      g.fillStyle = `hsl(${i * 60},60%,50%)`;
      g.fillRect(0, 0, 1600, 1200);
      const data = Buffer.from(await c.encode("jpeg", 80));
      const [m] = await db
        .insert(schema.mediaAssets)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          title,
          source: i === 4 ? "produit" : "upload",
          mime: "image/jpeg",
          data,
          size: data.length,
          sha256: createHash("sha256").update(data).digest("hex"),
          createdAt: new Date(NOW.getTime() - (10 - i) * 60_000),
        })
        .returning({ id: schema.mediaAssets.id });
      photos.push(m!.id);
    }
    await disconnectMeta(A.ctx, est);
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(ENV)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("réseaux et hashtags choisis en programmant (photo ou vidéo) : gardés, sans toucher aux autres réglages", async () => {
    const before = await getSocialSettings(A.ctx, est);
    await rememberSocialChoices(A.ctx, est, ["facebook"], ["#boeuf", "#paris11"]);
    const after = await getSocialSettings(A.ctx, est);
    expect(after).toMatchObject({ networks: ["facebook"], hashtags: "#boeuf #paris11", photoTime: before.photoTime });
    // Champ absent de l'écran : hashtags inchangés. Échec (réseau inconnu) : jamais une erreur pour l'appelant.
    await rememberSocialChoices(A.ctx, est, ["instagram"], null);
    await rememberSocialChoices(A.ctx, est, ["inconnu"], []);
    expect(await getSocialSettings(A.ctx, est)).toMatchObject({ networks: ["instagram"], hashtags: "#boeuf #paris11" });
    await saveSocialSettings(A.ctx, est, before);
  });

  it("C07-086 : programmer une photo pendant qu'un collègue change un réglage ne le remet pas", async () => {
    const before = await getSocialSettings(A.ctx, est);
    await Promise.all([1, 2, 3, 4, 5, 6].map(() => pool.query("select pg_sleep(0.05)")));
    await Promise.all([
      changeSocialSettings(A.ctx, est, () => ({ autoPhotos: true })),
      rememberSocialChoices(A.ctx, est, ["facebook"], ["#un"]),
      changeSocialSettings(A.ctx, est, () => ({ requireApproval: !before.requireApproval })),
    ]);
    expect(await getSocialSettings(A.ctx, est)).toMatchObject({
      autoPhotos: true,
      requireApproval: !before.requireApproval,
      networks: ["facebook"],
      hashtags: "#un",
    });
    await saveSocialSettings(A.ctx, est, before);
  });

  it("retour limité aux pages Instagram / Facebook", () => {
    expect(metaBack("/instagram/connexion")).toBe("/instagram/connexion");
    expect(metaBack("/administration/connexions")).toBe("/administration/connexions");
    expect(metaBack("/facebook/page")).toBe("/facebook/page");
    expect(metaBack("https://evil.test")).toBe("/administration/connexions");
    expect(metaBack("//evil.test")).toBe("/administration/connexions");
    expect(metaBack("/instagram/../admin")).toBe("/administration/connexions");
  });

  it("connexion Facebook Login : état vérifié, page unique reliée directement, jeton jamais exposé", async () => {
    await expect(beginMetaConnect(as("manager"), est, null)).rejects.toThrow(PermissionDeniedError);
    const { url, cookie } = await beginMetaConnect(A.ctx, est, "/facebook/connexion", undefined, NOW);
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://www.facebook.com/v25.0/dialog/oauth");
    expect(u.searchParams.get("redirect_uri")).toBe("https://altair.test/connect/oauth/meta/retour");
    const state = u.searchParams.get("state")!;
    await expect(finishMetaConnect(A.ctx, { code: "c", state: "autre" }, cookie, undefined, NOW)).rejects.toThrow(
      /expirée ou invalide/,
    );
    await expect(finishMetaConnect(B.ctx, { code: "c", state }, cookie, undefined, NOW)).rejects.toThrow(
      /expirée ou invalide/,
    );
    await expect(
      finishMetaConnect(A.ctx, { code: "c", state }, cookie, undefined, new Date(NOW.getTime() + 11 * 60_000)),
    ).rejects.toThrow(/expirée ou invalide/);
    await expect(finishMetaConnect(A.ctx, { error: "access_denied", state }, cookie, undefined, NOW)).rejects.toThrow(
      /annulée/,
    );
    const r = await finishMetaConnect(A.ctx, { code: "c", state }, cookie, undefined, NOW);
    expect(r).toEqual({ back: "/facebook/connexion", linked: "Page de test et @altair_test" });
    const st = await getMetaStatus(A.ctx, est);
    expect(st).toMatchObject({
      state: "connected",
      pageName: "Page de test",
      igUsername: "altair_test",
      appReady: true,
    });
    expect(JSON.stringify(st)).not.toMatch(/EAAPage/);
  });

  it("plusieurs pages : choix dans ALTAIR", async () => {
    const two: MetaFetcher = async (url, _init) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/me/accounts"))
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "111",
                name: "Brasserie",
                access_token: "EAAP1" + "z".repeat(40),
                instagram_business_account: { id: "17841400000000111", username: "brasserie" },
              },
              {
                id: "222",
                name: "Bistrot",
                access_token: "EAAP2" + "z".repeat(40),
                instagram_business_account: { id: "17841400000000222", username: "bistrot" },
              },
            ],
          }),
          { status: 200 },
        );
      if (u.pathname.endsWith("/oauth/access_token"))
        return new Response(JSON.stringify({ access_token: "EAAU" + "u".repeat(40) }), { status: 200 });
      return new Response(
        JSON.stringify({
          id: "222",
          name: "Bistrot",
          instagram_business_account: { id: "17841400000000222", username: "bistrot" },
        }),
        { status: 200 },
      );
    };
    const { url, cookie } = await beginMetaConnect(A.ctx, est, null, undefined, NOW);
    const state = new URL(url).searchParams.get("state")!;
    expect(await finishMetaConnect(A.ctx, { code: "c", state }, cookie, undefined, NOW, two)).toEqual({
      back: "/administration/connexions",
      linked: null,
    });
    const st = await getMetaStatus(A.ctx, est, undefined, NOW);
    expect(st.state).toBe("choose");
    expect(st.choices.map((c) => c.name)).toEqual(["Brasserie", "Bistrot"]);
    // SEC-12 : la page déjà reliée reste en service pendant le choix.
    const kept = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.establishmentId, est));
    expect(kept.find((r) => r.provider === "meta")?.status).toBe("connected");
    // Choix réservé à la personne qui a ouvert la fenêtre, et valable une heure.
    await expect(chooseMetaPage(A.ctx, est, "222", undefined, new Date(NOW.getTime() + 61 * 60_000))).rejects.toThrow(
      /expiré/,
    );
    await expect(chooseMetaPage(A.ctx, est, "999", undefined, NOW)).rejects.toThrow();
    await chooseMetaPage(A.ctx, est, "222", undefined, NOW);
    expect(await getMetaStatus(A.ctx, est, undefined, NOW)).toMatchObject({ state: "connected", pageName: "Bistrot" });
    // Retour à la page de test (transport fictif) pour la suite.
    const again = await beginMetaConnect(A.ctx, est, null, undefined, NOW);
    await finishMetaConnect(
      A.ctx,
      { code: "c", state: new URL(again.url).searchParams.get("state")! },
      again.cookie,
      undefined,
      NOW,
    );
  });

  it("case décochée dans la fenêtre Facebook : dite aussitôt, redemandée, puis oubliée une fois accordée", async () => {
    const granting =
      (status: string): MetaFetcher =>
      async (url) => {
        const u = new URL(url);
        const body = u.pathname.endsWith("/oauth/access_token")
          ? { access_token: "EAAuser" }
          : u.pathname.endsWith("/me/permissions")
            ? {
                data: [
                  { permission: "pages_manage_posts", status: "granted" },
                  { permission: "instagram_content_publish", status },
                  { permission: "business_management", status },
                ],
              }
            : { data: [{ id: "100200300", name: "Page de test", access_token: `EAAPage${"y".repeat(40)}` }] };
        return new Response(JSON.stringify(body), { status: 200 });
      };
    const link = async (fetcher?: MetaFetcher) => {
      const { url, cookie } = await beginMetaConnect(A.ctx, est, null, undefined, NOW);
      expect(new URL(url).searchParams.get("auth_type")).toBe("rerequest");
      const state = new URL(url).searchParams.get("state")!;
      await finishMetaConnect(A.ctx, { code: "c", state }, cookie, undefined, NOW, fetcher);
    };
    await link(granting("declined"));
    expect(await getMetaStatus(A.ctx, est, undefined, NOW)).toMatchObject({
      state: "connected",
      refused: "publier sur Instagram",
    });
    const alerts = (await marketingToday(A.ctx, est, parisDay(NOW), NOW)).alerts;
    expect(alerts.find((a) => a.text.includes("publier sur Instagram"))?.href).toBe("/administration/connexions");
    await link(granting("granted"));
    expect((await getMetaStatus(A.ctx, est, undefined, NOW)).refused).toBeNull();
    // Lecture des autorisations impossible : la page est reliée quand même, sans fausse alerte.
    await link(async (url, init) =>
      url.includes("/me/permissions") ? new Response("{}", { status: 500 }) : granting("granted")(url, init),
    );
    expect(await getMetaStatus(A.ctx, est, undefined, NOW)).toMatchObject({ state: "connected", refused: null });
    await link();
  });

  it("Instagram rattaché à la page après la liaison : retrouvé seul", async () => {
    const IC = schema.integrationConnections;
    const row = async () =>
      (await db.select().from(IC).where(eq(IC.establishmentId, est))).find((r) => r.provider === "meta")!;
    const before = await row();
    const cfg = before.publicConfig as Record<string, unknown>;
    const old = new Date(Date.now() - 10 * 60_000);
    await db
      .update(IC)
      .set({ publicConfig: { ...cfg, igUserId: null, igUsername: null }, lastSyncAt: old })
      .where(eq(IC.id, before.id));
    const noIg: MetaFetcher = async () =>
      new Response(JSON.stringify({ id: "1", name: "Page de test" }), { status: 200 });
    await expect(getInstagramProfile(as("viewer"), est, undefined, noIg)).rejects.toThrow(/Comptes liés/);
    // Recherche espacée : un second appel immédiat n'interroge pas Meta.
    let calls = 0;
    const counting: MetaFetcher = async (...a) => {
      calls++;
      return noIg(...a);
    };
    await expect(getInstagramProfile(as("viewer"), est, undefined, counting)).rejects.toThrow();
    expect(calls).toBe(0);
    await db.update(IC).set({ lastSyncAt: old }).where(eq(IC.id, before.id));
    expect(await getInstagramProfile(as("viewer"), est)).toMatchObject({ username: "altair_test" });
    expect(((await row()).publicConfig as Record<string, unknown>).igUserId).toBe("17841400000000001");
  });

  it("profil Instagram en lecture, page Facebook modifiable", async () => {
    expect(await getInstagramProfile(as("viewer"), est)).toMatchObject({ username: "altair_test", followers: 1312 });
    expect(await getFacebookPage(as("viewer"), est)).toMatchObject({
      name: "Page de test",
      about: "Brasserie de test",
    });
    await expect(
      saveFacebookPage(as("viewer"), est, { about: "x", phone: "", website: "", email: "" }),
    ).rejects.toThrow(PermissionDeniedError);
    await saveFacebookPage(A.ctx, est, {
      about: "Cuisine de saison",
      phone: "01 23 45 67 89",
      website: "https://altair.paris",
      email: "contact@example.com",
    });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "social.page_update")));
    expect(audit).toHaveLength(1);
  });

  it("page Facebook : seuls les champs touchés partent, les autres jours restent ceux en ligne (tour 55)", async () => {
    const envois: Record<string, string>[] = [];
    const meta: MetaFetcher = async (url, init) => {
      if ((init?.method ?? "GET") === "POST") {
        envois.push(Object.fromEntries(new URLSearchParams(String(init!.body))));
        return Response.json({ success: true });
      }
      return Response.json({
        id: "1",
        name: "Page de test",
        phone: "voir le site",
        hours: { mon_1_open: "18:00", mon_1_close: "23:00", tue_1_open: "12:00", tue_1_close: "14:00" },
      });
    };
    const jours = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => `h_${d}`);
    const lu = { about: "Neuve", phone: "voir le site", website: "", email: "" };
    const sauf = (...k: string[]) =>
      new Set(["about", "phone", "website", "email", ...jours].filter((x) => !k.includes(x)));
    const envoie = (hours: Record<string, string>, same: ReadonlySet<string>) =>
      saveFacebookPage(A.ctx, est, { ...lu, hours }, db, meta, same);
    // Présentation seule : ni le numéro mal écrit chez Facebook, ni les horaires ne partent.
    expect(await envoie({}, sauf("about"))).toBe(true);
    expect(envois.map(({ access_token: _, ...x }) => x)).toMatchObject([{ about: "Neuve" }]);
    expect(envois[0]).not.toHaveProperty("phone");
    expect(envois[0]).not.toHaveProperty("hours");
    // Mardi touché : le lundi, changé par un collègue depuis, est repris tel qu'il est en ligne.
    await envoie({ tue_1_open: "12:00", tue_1_close: "15:00" }, sauf("h_tue"));
    expect(JSON.parse(envois[1]!.hours!)).toEqual({
      mon_1_open: "18:00",
      mon_1_close: "23:00",
      tue_1_open: "12:00",
      tue_1_close: "15:00",
    });
    // Mardi vidé : fermé.
    await envoie({}, sauf("h_tue"));
    expect(JSON.parse(envois[2]!.hours!)).toEqual({ mon_1_open: "18:00", mon_1_close: "23:00" });
    expect(await envoie({}, sauf())).toBe(false);
    expect(envois).toHaveLength(3);
    // Numéro copié d'une page web ou écrit avec l'indicatif entre parenthèses : accepté ; du texte : refusé (tour 149).
    for (const phone of [
      "01\u00a042\u202f00 00\u00a000",
      "(+33) 1 42 00 00 00",
      "01/42/00/00/00",
      "01\u201142\u201100\u201100\u201100",
    ]) {
      envois.length = 0;
      expect(await saveFacebookPage(A.ctx, est, { ...lu, phone, hours: {} }, db, meta, sauf("phone")), phone).toBe(
        true,
      );
      expect(envois[0]!.phone).toMatch(/^[\d+() /-]+$/);
    }
    for (const phone of ["(((((((", "voir le site", "12"])
      await expect(saveFacebookPage(A.ctx, est, { ...lu, phone, hours: {} }, db, meta, sauf("phone"))).rejects.toThrow(
        /mal écrit/,
      );
  });

  it("horaires saisis une fois (v0.635, MKX-12) : les horaires Google partent sur la page Facebook, audités", async () => {
    const week = {
      MONDAY: [],
      TUESDAY: [{ open: "12:00", close: "14:30" }],
      WEDNESDAY: [],
      THURSDAY: [],
      FRIDAY: [],
      SATURDAY: [],
      SUNDAY: [],
    };
    await expect(syncFacebookHours(as("viewer"), est, week)).rejects.toThrow(PermissionDeniedError);
    expect(await syncFacebookHours(A.ctx, est, week)).toEqual({ sent: true });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "social.page_hours_sync")));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({
      hours: { tue_1_open: "12:00", tue_1_close: "14:30" },
      source: "fiche Google",
    });
  });

  it("photothèque : photo, carrousel, story ; JPEG servi à Meta, publié", async () => {
    const lib = await socialPhotoLibrary(A.ctx, est);
    expect(lib.photos.map((p) => p.id)).not.toContain(photos[4]);
    expect(lib.unused).toBe(4);
    const at = local(new Date(NOW.getTime() + 3 * 3_600_000));
    await expect(
      schedulePhotoPost(
        A.ctx,
        {
          establishmentId: est,
          mediaIds: [photos[0]!],
          kind: "carrousel",
          networks: ["instagram"],
          caption: "x",
          scheduledAt: at,
        },
        NOW,
      ),
    ).rejects.toThrow(/2 à 10|au moins 2/);
    await expect(
      schedulePhotoPost(
        A.ctx,
        {
          establishmentId: est,
          mediaIds: [photos[4]!],
          kind: "post",
          networks: ["instagram"],
          caption: "x",
          scheduledAt: at,
        },
        NOW,
      ),
    ).rejects.toThrow(/introuvable/);
    await expect(
      schedulePhotoPost(
        B.ctx,
        {
          establishmentId: est,
          mediaIds: [photos[0]!],
          kind: "post",
          networks: ["instagram"],
          caption: "x",
          scheduledAt: at,
        },
        NOW,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    const car = await schedulePhotoPost(
      A.ctx,
      {
        establishmentId: est,
        mediaIds: [photos[0]!, photos[1]!, photos[2]!],
        kind: "carrousel",
        networks: ["instagram", "facebook"],
        caption: "Trois moments",
        scheduledAt: at,
      },
      NOW,
    );
    // Double clic (tour 6 Marketing) : la même publication n'est pas prévue deux fois.
    await expect(
      schedulePhotoPost(
        A.ctx,
        {
          establishmentId: est,
          mediaIds: [photos[0]!, photos[1]!, photos[2]!],
          kind: "carrousel",
          networks: ["facebook", "instagram"],
          caption: "Trois moments",
          scheduledAt: at,
        },
        NOW,
      ),
    ).rejects.toThrow(/déjà prévue/);
    const story = await schedulePhotoPost(
      A.ctx,
      {
        establishmentId: est,
        mediaIds: [photos[3]!],
        kind: "story",
        networks: ["instagram"],
        caption: "",
        scheduledAt: at,
      },
      NOW,
    );
    // Réponse perdue par le réseau (tour 28) : la même story, sans texte, n'est pas ajoutée ; une autre photo l'est.
    const encore = (photo: string) =>
      schedulePhotoPost(
        A.ctx,
        {
          establishmentId: est,
          mediaIds: [photo],
          kind: "story",
          networks: ["instagram"],
          caption: "",
          scheduledAt: at,
        },
        NOW,
      );
    await expect(encore(photos[3]!)).rejects.toThrow(/déjà prévue/);
    await cancelPost(A.ctx, await encore(photos[0]!));
    // Déjà en ligne : refusée aussi.
    await db.update(schema.socialPosts).set({ status: "publie" }).where(eq(schema.socialPosts.id, story));
    await expect(encore(photos[3]!)).rejects.toThrow(/déjà partie/);
    // Retirée à l'instant pour une mauvaise photo : la même légende peut repartir (C04-385).
    await db
      .update(schema.socialPosts)
      .set({ external: { facebook: { id: "1_2", retiree: new Date().toISOString(), parAltair: true } } })
      .where(eq(schema.socialPosts.status, "publie"));
    await expect(encore(photos[3]!)).resolves.toBeTruthy();
    await db.update(schema.socialPosts).set({ status: "planifie" }).where(eq(schema.socialPosts.id, story));
    // Audit 360° (C04-002) : une story, sans légende, se déplace ; une photo garde sa légende obligatoire.
    const later = local(new Date(NOW.getTime() + 3.5 * 3_600_000));
    await updatePost(A.ctx, story, { networks: ["instagram"], caption: "", scheduledAt: later }, NOW);
    // Année mal choisie : jamais partie, elle serait restée « prévue » (tour 157).
    await expect(
      updatePost(A.ctx, story, { networks: ["instagram"], caption: "", scheduledAt: `2099${later.slice(4)}` }, NOW),
    ).rejects.toThrow(/vérifiez l'année/);
    expect(local((await getPost(A.ctx, story)).scheduledAt)).toBe(later);
    await expect(
      updatePost(A.ctx, car, { networks: ["instagram"], caption: "", scheduledAt: later }, NOW),
    ).rejects.toThrow(/légende est vide/);
    const [row] = await db
      .select({ token: schema.socialPosts.publicToken })
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.id, car));
    const img = await readPublicPostImage(row!.token, 2);
    expect(img?.mime).toBe("image/jpeg");
    const { loadImage } = await import("@napi-rs/canvas");
    expect((await loadImage(img!.data)).width).toBe(1440); // réduite à 1440 px de large
    expect(await readPublicPostImage(row!.token, 4)).toBeNull();
    const r = await runSocialPublisher(new Date(NOW.getTime() + 4 * 3_600_000), "https://altair.test");
    expect(r.published).toBeGreaterThanOrEqual(2);
    expect(await getPost(A.ctx, car)).toMatchObject({ status: "publie", kind: "carrousel" });
    expect(await getPost(A.ctx, story)).toMatchObject({ status: "publie", kind: "story" });
    expect((await socialPhotoLibrary(A.ctx, est)).unused).toBe(0);
  });

  it("vidéo (v0.637) : envoi par morceaux, index remis devant, reel Instagram + vidéo Facebook, lue par plages, effacée après", async () => {
    const file = tinyMp4(8, false, new Uint8Array(VIDEO_PART_BYTES + 1000).fill(5));
    await expect(
      startVideoUpload(A.ctx, est, { fileName: "x.avi", mime: "video/x-msvideo", size: 10 }),
    ).rejects.toThrow(/MP4 ou MOV/);
    await expect(
      startVideoUpload(A.ctx, est, { fileName: "x.mp4", mime: "video/mp4", size: 101 * 1024 * 1024 }),
    ).rejects.toThrow(/100 Mo/);
    await expect(
      startVideoUpload(as("viewer"), est, { fileName: "x.mp4", mime: "video/mp4", size: 10 }),
    ).rejects.toThrow(PermissionDeniedError);
    const up = await startVideoUpload(A.ctx, est, { fileName: "plat.mp4", mime: "video/mp4", size: file.byteLength });
    expect(up.parts).toBe(2);
    await expect(putVideoPart(B.ctx, up.id, 0, file.subarray(0, VIDEO_PART_BYTES))).rejects.toThrow();
    await putVideoPart(A.ctx, up.id, 1, file.subarray(VIDEO_PART_BYTES));
    await expect(finishVideoUpload(A.ctx, up.id)).rejects.toThrow(/incomplet/);
    await putVideoPart(A.ctx, up.id, 0, file.subarray(0, VIDEO_PART_BYTES));
    expect(await finishVideoUpload(A.ctx, up.id)).toEqual({ id: up.id, seconds: 8, advice: null });
    const at = local(new Date(NOW.getTime() + 3 * 3_600_000));
    await expect(
      schedulePhotoPost(
        A.ctx,
        { establishmentId: est, mediaIds: [], kind: "reel", networks: ["instagram"], caption: "x", scheduledAt: at },
        NOW,
      ),
    ).rejects.toThrow(/invalide/);
    const id = await scheduleVideoPost(
      A.ctx,
      {
        establishmentId: est,
        videoId: up.id,
        networks: ["instagram", "facebook"],
        caption: "En cuisine",
        scheduledAt: at,
      },
      NOW,
    );
    const [v] = await db
      .select({ token: schema.socialVideos.publicToken })
      .from(schema.socialVideos)
      .where(eq(schema.socialVideos.id, up.id));
    const whole = await readPublicVideo(v!.token, null);
    expect(whole!.total).toBe(file.byteLength);
    const lire = async (v: typeof whole) => Buffer.from(await new Response(v!.stream).arrayBuffer());
    const tout = await lire(whole);
    expect(tout.byteLength).toBe(file.byteLength);
    expect(inspectMp4(new Uint8Array(tout)).moovFirst).toBe(true);
    const part = await readPublicVideo(v!.token, { start: VIDEO_PART_BYTES - 2, end: VIDEO_PART_BYTES + 1 });
    expect((await lire(part)).equals(tout.subarray(VIDEO_PART_BYTES - 2, VIDEO_PART_BYTES + 2))).toBe(true);
    // Ce que demandent Meta et les téléphones : plage ouverte, plage hors du fichier, adresse inconnue (tour 87).
    const demander = (token: string, range?: string) =>
      videoRoute(new Request("https://altair.test/v", range ? { headers: { range } } : undefined), {
        params: Promise.resolve({ token }),
      });
    const ouverte = await demander(v!.token, "bytes=10-");
    expect(ouverte.status).toBe(206);
    expect(ouverte.headers.get("content-range")).toBe(`bytes 10-${tout.byteLength - 1}/${tout.byteLength}`);
    expect(Buffer.from(await ouverte.arrayBuffer()).equals(tout.subarray(10))).toBe(true);
    const dehors = await demander(v!.token, `bytes=${tout.byteLength}-`);
    expect(dehors.status).toBe(416);
    expect(dehors.headers.get("content-range")).toBe(`bytes */${tout.byteLength}`);
    expect((await demander("x".repeat(32), "bytes=0-")).status).toBe(404);
    const r = await runSocialPublisher(new Date(NOW.getTime() + 4 * 3_600_000), "https://altair.test");
    expect(r.published).toBeGreaterThanOrEqual(1);
    const post = await getPost(A.ctx, id);
    expect(post).toMatchObject({ status: "publie", kind: "reel" });
    expect(post.video).toMatchObject({ fileName: "plat.mp4", seconds: 8, status: "pret" });
    expect(Object.keys(post.external).sort()).toEqual(["facebook", "instagram"]);
    // Données gardées 2 jours après la publication, puis effacées ; la vidéo n'est plus servie.
    expect(await purgeSocialVideos(new Date(NOW.getTime() + 86_400_000))).toBe(0);
    expect(await purgeSocialVideos(new Date(Date.now() + 3 * 86_400_000))).toBe(1);
    expect(await readPublicVideo(v!.token, null)).toBeNull();
    // Reprise d'un envoi effacé entre-temps : le message dit quoi faire (tour 47).
    await expect(putVideoPart(A.ctx, up.id, 0, file.subarray(0, VIDEO_PART_BYTES))).rejects.toThrow(/trop ancien/);
    await expect(
      scheduleVideoPost(
        A.ctx,
        { establishmentId: est, videoId: up.id, networks: ["instagram"], caption: "x", scheduledAt: at },
        NOW,
      ),
    ).rejects.toThrow(/pas encore envoyée/);
  });

  it("photos automatiques : rotation sans répétition, une fois par créneau", async () => {
    await saveSocialSettings(A.ctx, est, {
      networks: ["instagram"],
      requireApproval: true,
      autoMenu: false,
      menuTime: "11:00",
      autoEvents: false,
      eventTime: "18:00",
      closureDaysBefore: 3,
      autoReviews: false,
      reviewMinRating: 5,
      reviewTime: "17:30",
      autoPhotos: true,
      photosPerWeek: 7,
      photoTime: "12:00",
    });
    const before = await db
      .select({ id: schema.socialPosts.id })
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.source, "photo"));
    expect(before).toHaveLength(0);
    await saveSocialAuto(A.ctx, est, {
      ...AUTO,
      networks: ["instagram"],
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      srcClosures: false,
      srcSeasonal: false,
    });
    // Un créneau par jour, préparé deux jours avant au plus (jours libérés des publications des essais précédents).
    await db.delete(schema.socialPosts);
    expect(await generateAutoPosts(NOW)).toBe(2);
    expect(await generateAutoPosts(NOW)).toBe(0);
    const made = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.source, "photo"));
    expect(new Set(made.map((x) => x.mediaIds[0])).size).toBe(2);
    const p = made[0];
    expect(p).toMatchObject({ status: "a_valider", kind: "post" });
    expect(p!.mediaIds).toHaveLength(1);
    expect(photos.slice(0, 4)).toContain(p!.mediaIds[0]);
  });
});
