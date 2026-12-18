import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveVisual } from "@/lib/services/marketing/studio";
import { addReview } from "@/lib/services/marketing/reputation";
import {
  AWAITING_ACCESS,
  SocialError,
  approvePost,
  attachPostImage,
  cancelPost,
  disconnectMeta,
  generateAutoPosts,
  getMetaStatus,
  getPost,
  getSocialSettings,
  listPosts,
  pendingApprovalCount,
  postsNeedingImage,
  readPostImage,
  readPublicPostImage,
  renderPendingImages,
  refreshSocialStats,
  retryPost,
  runSocialPublisher,
  saveMetaConnection,
  saveSocialSettings,
  schedulePost,
  socialStats,
  updatePost,
  beginMetaConnect,
  chooseMetaPage,
  finishMetaConnect,
  getFacebookPage,
  getInstagramProfile,
  metaBack,
  saveFacebookPage,
  schedulePhotoPost,
  socialPhotoLibrary,
} from "@/lib/services/marketing/social";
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
  A = await makeTenant("Social");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Social SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil Test", city: "Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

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
    await expect(approvePost(A.ctx, post)).rejects.toThrow(/Action impossible/);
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
    await expect(cancelPost(A.ctx, p!.id)).rejects.toThrow(/Action impossible/);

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
    const fb = await socialStats(A.ctx, [est], TODAY, TODAY, "facebook", later);
    expect(fb.figures.find((f) => f.key === "social.saved")).toMatchObject({ value: null, status: "missing" });
  });

  it("erreur Meta : nouvel essai puis échec après 3 essais, puis nouvel essai manuel", async () => {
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
    await runSocialPublisher(t, "https://altair.test", db, down);
    await runSocialPublisher(t, "https://altair.test", db, down);
    const failed = await getPost(A.ctx, id);
    expect(failed).toMatchObject({ status: "echec", attempts: 3 });
    expect(failed.lastError).toMatch(/Service indisponible/);
    await retryPost(A.ctx, id);
    expect(await getPost(A.ctx, id)).toMatchObject({ status: "planifie", attempts: 0, lastError: null });
    await cancelPost(A.ctx, id);
    expect((await getPost(A.ctx, id)).status).toBe("annule");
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

  it("menu du jour, événement, fermeture exceptionnelle et bel avis : à valider, une seule fois chacun", async () => {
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

    const n = await generateAutoPosts(NOW);
    expect(n).toBe(5); // menu, événement complet, fermeture à J+2 (pas celle à J+20), deux avis 5 ★ assez longs
    expect(await generateAutoPosts(NOW)).toBe(0);
    const auto = (await listPosts(A.ctx, [est], TODAY, addDaysIso(TODAY, 3))).filter((p) => p.source !== "manuel");
    expect(auto.every((p) => p.status === "a_valider")).toBe(true);
    const bySource: Record<string, typeof auto> = {};
    for (const p of auto) (bySource[p.source] ??= []).push(p);
    expect(bySource.menu_du_jour).toHaveLength(1);
    expect(bySource.menu_du_jour![0]).toMatchObject({
      visualId: menu,
      time: "11:00",
      day: TODAY,
      imageFormat: "portrait",
    });
    expect(bySource.menu_du_jour![0]!.caption).toMatch(/Blanquette/);
    expect(bySource.menu_du_jour![0]!.caption).toMatch(/#bistrot #paris/);
    expect(bySource.evenement![0]).toMatchObject({ visualId: event, time: "18:00" });
    // Au plus 2 publications par jour (réglage par défaut) : les suivantes glissent au lendemain, le menu du jour jamais.
    const perDay = new Map<string, number>();
    for (const p of auto) perDay.set(p.day, (perDay.get(p.day) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
    expect([TODAY, addDaysIso(TODAY, 1)]).toContain(bySource.evenement![0]!.day);
    expect(bySource.fermeture![0]!.day < addDaysIso(TODAY, 2)).toBe(true); // annonce toujours avant la fermeture
    expect(bySource.fermeture).toHaveLength(1);
    expect(bySource.fermeture![0]!.caption).toMatch(/Fermeture exceptionnelle/);
    expect(bySource.fermeture![0]!.caption).toMatch(/Inventaire annuel/);
    const reviews = bySource.avis!;
    expect(new Set(reviews.map((r) => r.day)).size).toBe(2); // au plus un avis par jour
    expect(reviews.map((r) => r.caption).join()).toMatch(/Marie D\./);
    expect(reviews.map((r) => r.caption).join()).not.toMatch(/Dupont/);
    expect(await pendingApprovalCount(A.ctx, [est])).toBe(5);
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "social_a_valider")));
    expect(bell).toHaveLength(1);
    expect(bell[0]).toMatchObject({
      userId: A.userId,
      title: "5 publications Instagram / Facebook à valider",
      href: "/instagram",
    });

    // Visuels créés pour la fermeture et les avis : dessinés ensuite par le serveur (passe du planificateur).
    expect((await postsNeedingImage(A.ctx, [est])).length).toBeGreaterThanOrEqual(5);
    expect(await renderPendingImages()).toBeGreaterThanOrEqual(5);
    expect(await postsNeedingImage(A.ctx, [est])).toEqual([]);
    const closure = await readPostImage(A.ctx, bySource.fermeture![0]!.id);
    expect(pngSize(new Uint8Array(closure.data))).toEqual({ w: 1080, h: 1080 });
    const menuImg = await readPostImage(A.ctx, bySource.menu_du_jour![0]!.id);
    expect(pngSize(new Uint8Array(menuImg.data))).toEqual({ w: 1080, h: 1350 });
    await approvePost(A.ctx, bySource.menu_du_jour![0]!.id);
    expect(await getPost(A.ctx, bySource.menu_du_jour![0]!.id)).toMatchObject({ status: "planifie" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "social.post_auto")));
    expect(audit).toHaveLength(5);
  });

  it("sans validation : planifiée directement ; organisation de démonstration ignorée", async () => {
    await saveSocialSettings(A.ctx, est, {
      networks: ["facebook"],
      requireApproval: false,
      autoMenu: false,
      menuTime: "11:00",
      autoEvents: true,
      eventTime: "18:00",
      closureDaysBefore: 3,
      autoReviews: false,
      reviewMinRating: 5,
      reviewTime: "17:30",
    });
    await saveVisual(A.ctx, {
      establishmentId: est,
      template: "evenement",
      format: "facebook",
      content: { title: "Beaujolais nouveau", when: "Jeudi soir" },
    });
    await db
      .update(schema.studioVisuals)
      .set({ updatedAt: new Date(NOW.getTime() - 60_000) })
      .where(eq(schema.studioVisuals.title, "Beaujolais nouveau"));
    expect(await generateAutoPosts(NOW)).toBe(1);
    const p = (await listPosts(A.ctx, [est], TODAY, addDaysIso(TODAY, 5))).find(
      (x) => x.visualTitle === "Beaujolais nouveau",
    )!;
    expect(p).toMatchObject({ status: "planifie", networks: ["facebook"] });
    await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, A.org.id));
    await saveVisual(A.ctx, {
      establishmentId: est,
      template: "evenement",
      format: "carre",
      content: { title: "Démo", when: "Demain" },
    });
    expect(await generateAutoPosts(NOW)).toBe(0);
    await db.update(schema.organizations).set({ isDemo: false }).where(eq(schema.organizations.id, A.org.id));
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
    expect(await generateAutoPosts(NOW)).toBe(1);
    expect(await generateAutoPosts(NOW)).toBe(0);
    const [p] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.source, "photo"));
    expect(p).toMatchObject({ status: "a_valider", kind: "post" });
    expect(p!.mediaIds).toHaveLength(1);
    expect(photos.slice(0, 4)).toContain(p!.mediaIds[0]);
  });
});
