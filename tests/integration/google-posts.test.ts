/**
 * Actualités Google (v0.133, ADR-144) : rythme, préparation (IA simulée ou modèle), validation, publication automatique (désactivée
 * par défaut, confirmation tapée), démonstration, arrêt d'urgence, mots interdits, accès Google absent, essais, rapprochement d'une
 * publication interrompue, fin d'accès, isolation des organisations, audit.
 * Google n'est JAMAIS appelé : un faux Google (fetcher injecté) répond, et `fetch` lève une erreur s'il était utilisé.
 */
import { chacun } from "@/lib/ops/chacun";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, ne, isNull, like, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { seal } from "@/lib/auth/secret-box";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveReputationPolicy } from "@/lib/services/marketing/reputation-policy";
import { setPaused } from "@/lib/services/steering/automations";
import { aiMonthSpend } from "@/lib/services/steering/ai-budget";
import {
  GOOGLE_ACCOUNT_PROVIDER,
  disconnectGoogleAccount,
  sealGoogleTokens,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import { previewEstablishmentDeletion } from "@/lib/services/account/establishment-deletion";
import { AWAITING_API, AWAITING_GOOGLE, SETTINGS_RHYTHM_CHANGED } from "@/lib/services/marketing/google-posts-commun";
import {
  approveGooglePost,
  cancelGooglePost,
  createGooglePost,
  googlePostsOutside,
  listGooglePosts,
  publishGooglePostNow,
  restoreGooglePost,
  retryGooglePost,
  updateGooglePost,
} from "@/lib/services/marketing/google-posts";
import {
  expireGoogleDrafts,
  generateGooglePostDrafts,
  regenerateSuggestion,
} from "@/lib/services/marketing/google-posts-brouillons";
import {
  getGooglePostSettings,
  saveGooglePostSettings,
  setGooglePostAutopublish,
} from "@/lib/services/marketing/google-posts-reglages";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { publishDueGooglePosts } from "@/lib/services/marketing/google-posts-envoi";
import { readPublicGooglePostImage } from "@/lib/services/marketing/google-posts-visuels";
import { avecPanneBase, accesArrete, makeTenant, resetTestDatabase } from "./helpers";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const ACCESS = "ya29.access-token-SECRET";
const LOC1 = "accounts/1/locations/10",
  LOC2 = "accounts/1/locations/11";
const G = schema.googlePosts,
  IC = schema.integrationConnections;

/* ───────── Faux Google ───────── */
const calls: string[] = [];
const failures: number[] = [];
const store = new Map<string, { name: string; summary: string; createTime: string }[]>();
let seq = 0;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  calls.push(`${init.method} ${u.pathname}`);
  if (init.headers.Authorization !== `Bearer ${ACCESS}`) return res(401, {});
  const m = u.pathname.match(/^\/v4\/(accounts\/\d+\/locations\/\d+)\/localPosts(?:\/(\w+))?$/);
  if (!m) return res(404, {});
  const list = store.get(m[1]!) ?? [];
  if (init.method === "GET" && !m[2]) return res(200, { localPosts: list });
  if (init.method === "DELETE") {
    store.set(
      m[1]!,
      list.filter((x) => !x.name.endsWith(`/${m[2]}`)),
    );
    return res(200, {});
  }
  if (init.method === "POST") {
    const fail = failures.shift();
    if (fail === 403) return res(403, { error: { status: "PERMISSION_DENIED", message: "Quota exceeded: limit 0" } });
    if (fail === 4031)
      return res(403, { error: { status: "PERMISSION_DENIED", message: "The caller does not have permission" } });
    if (fail) return res(fail, { error: { status: "ERR" } });
    const body = JSON.parse(init.body!) as { summary: string };
    const p = { name: `${m[1]}/localPosts/p${++seq}`, summary: body.summary, createTime: new Date().toISOString() };
    store.set(m[1]!, [...list, p]);
    return res(200, { ...p, state: "LIVE", searchUrl: `https://g.test/${seq}` });
  }
  return res(404, {});
};
const throwing: GoogleFetcher = async () => {
  throw new Error("Google ne doit pas être appelé");
};
const http: HttpFetcher = async () => ({ ok: true, status: 200, json: async () => ({}) });
const posts = () => calls.filter((c) => c.startsWith("POST")).length;

let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  D: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string, estB: string, estD: string;
const T = new Date("2026-12-01T08:00:00Z"); // mardi 1er décembre, 9 h à Paris
const WED = new Date("2026-12-02T09:00:00Z"); // mercredi 10 h à Paris
const later = (min: number, from = T) => new Date(from.getTime() + min * 60_000);
const SETTINGS = {
  enabled: true,
  scheduleMode: "weekdays" as const,
  weekdays: [3],
  perWeek: 2,
  postTime: "10:00",
  leadHours: 48,
  srcMenu: true,
  srcEvents: true,
  srcHours: true,
  srcBestSellers: false,
  srcSeasonal: true,
  srcReviews: true,
  reviewMinRating: 5,
  defaultCtaType: "BOOK",
  defaultCtaUrl: "https://altair.test/reserver/abc",
  language: "fr" as const,
};
const MANUAL = (when: string, summary = "Notre nouvelle carte d'hiver est arrivée : venez la goûter !") => ({
  topicType: "STANDARD",
  summary,
  ctaType: "CALL",
  scheduledFor: when,
});
const postOf = async (id: string) => (await db.select().from(G).where(eq(G.id, id)))[0]!;
const audits = async (org: string, action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, org), eq(schema.auditLog.action, action)));

async function connectGoogle(org: string, by: string, ests: [string, string][]) {
  await db.insert(IC).values({
    organizationId: org,
    establishmentId: null,
    provider: GOOGLE_ACCOUNT_PROVIDER,
    status: "connected",
    secretEnc: sealGoogleTokens({
      accessToken: ACCESS,
      refreshToken: "1//refresh",
      expiresAt: "2030-01-01T00:00:00Z",
    }),
    publicConfig: {
      connectedBy: by,
      connectedAt: "2026-11-01T00:00:00Z",
      account: "resto@gmail.com",
      businessProfile: true,
      scopes: [],
    },
  });
  for (const [est, loc] of ests)
    await db.insert(IC).values({
      organizationId: org,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: loc, title: "Fiche" },
    });
}
async function addReview(
  org: string,
  est: string,
  by: string,
  rating: number,
  author: string,
  text: string,
  createdAt = later(-60 * 24),
) {
  await db.insert(schema.reviews).values({
    organizationId: org,
    establishmentId: est,
    source: "google",
    reviewedOn: "2026-11-30",
    rating,
    author,
    text,
    fingerprint: `f-${++seq}`,
    createdBy: by,
    createdAt,
  });
}

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Actus", "owner", ["marketing"]);
  B = await makeTenant("Autre", "owner", ["marketing"]);
  D = await makeTenant("Demo", "owner", ["marketing"]);
  await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, D.ctx.organizationId));
  const co = await createCompany(A.ctx, { legalName: "Actus SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "B SAS" })).id,
      name: "Ailleurs",
    })
  ).id;
  estD = (
    await createEstablishment(D.ctx, {
      companyId: (await createCompany(D.ctx, { legalName: "D SAS" })).id,
      name: "Démo",
    })
  ).id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});
beforeEach(() => {
  failures.length = 0;
});

describe("droits, périmètre et réglages", () => {
  it("lecture seule pour un rôle sans gestion, établissement d'une autre organisation refusé", async () => {
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(saveGooglePostSettings(viewer, est1, SETTINGS)).rejects.toThrow(PermissionDeniedError);
    await expect(createGooglePost(viewer, est1, MANUAL("2026-12-03T10:00"), T)).rejects.toThrow(PermissionDeniedError);
    expect((await getGooglePostSettings(viewer, est1)).configured).toBe(false);
    await expect(saveGooglePostSettings(B.ctx, est1, SETTINGS)).rejects.toThrow();
    await expect(getGooglePostSettings(B.ctx, est1)).rejects.toThrow();
    await expect(createGooglePost(B.ctx, est1, MANUAL("2026-12-03T10:00"), T)).rejects.toThrow();
  });

  it("par défaut : rien de préparé, publication automatique désactivée, état honnête", async () => {
    const st = await getGooglePostSettings(A.ctx, est1);
    expect(st).toMatchObject({ configured: false, enabled: false, autopublish: false });
    expect(st.readiness).toMatchObject({ ready: false, code: "account" });
    const id = process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    expect((await getGooglePostSettings(A.ctx, est1)).readiness.code).toBe("api");
    process.env.GOOGLE_OAUTH_CLIENT_ID = id;
    // C07-137 : contrôlée aussi quand aucun bouton n'est choisi.
    await expect(
      saveGooglePostSettings(A.ctx, est1, { ...SETTINGS, defaultCtaType: null, defaultCtaUrl: "javascript:alert(1)" }),
    ).rejects.toThrow(/Adresse du bouton invalide/);
    await expect(saveGooglePostSettings(A.ctx, est1, { ...SETTINGS, defaultCtaUrl: "http://pas-sur" })).rejects.toThrow(
      /https/,
    );
    await expect(saveGooglePostSettings(A.ctx, est1, { ...SETTINGS, weekdays: [] })).rejects.toThrow(
      /au moins un jour/,
    );
    await saveGooglePostSettings(A.ctx, est1, SETTINGS, T);
    expect(await audits(A.ctx.organizationId, "google_post.settings_save")).toHaveLength(1);
  });
});

describe("publication automatique : verrous", () => {
  it("refusée sans confirmation, sans Google relié, pour la démonstration", async () => {
    await expect(setGooglePostAutopublish(A.ctx, est1, true, "oui", T)).rejects.toThrow(/PUBLIER AUTOMATIQUEMENT/);
    await expect(setGooglePostAutopublish(A.ctx, est1, true, "PUBLIER AUTOMATIQUEMENT", T)).rejects.toThrow(
      /Reliez d'abord le compte Google/,
    );
    await connectGoogle(D.ctx.organizationId, D.userId, [[estD, "accounts/9/locations/90"]]);
    await saveGooglePostSettings(D.ctx, estD, SETTINGS, T);
    await expect(setGooglePostAutopublish(D.ctx, estD, true, "PUBLIER AUTOMATIQUEMENT", T)).rejects.toThrow(
      /démonstration/,
    );
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(setGooglePostAutopublish(viewer, est1, true, "PUBLIER AUTOMATIQUEMENT", T)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect((await getGooglePostSettings(A.ctx, est1)).autopublish).toBe(false);
  });
});

describe("préparation des brouillons", () => {
  it("sans clé d'IA : modèle ALTAIR, extrait d'avis sans nom, à valider, cloche, une seule fois par jour", async () => {
    await addReview(
      A.ctx.organizationId,
      est1,
      A.userId,
      5,
      "Marie Curie",
      "Accueil chaleureux et blanquette parfaite, un vrai régal, merci Marie Curie !",
    );
    // Accès arrêté : rien n'est préparé (C16-168).
    await accesArrete(A.ctx.organizationId, true);
    expect(await generateGooglePostDrafts(T)).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    expect(await generateGooglePostDrafts(T)).toBe(1);
    const [p] = await db.select().from(G).where(eq(G.establishmentId, est1));
    expect(p).toMatchObject({
      status: "brouillon",
      generator: "modele",
      source: "avis",
      scheduledFor: WED,
      ctaType: "BOOK",
      ctaUrl: "https://altair.test/reserver/abc",
      aiCostUsd: null,
    });
    expect(p!.summary).not.toMatch(/Marie|Curie/);
    expect(p!.rationale).toMatch(/aucune clé d'IA/);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "google_post_a_valider"),
        ),
      );
    expect(notes.length).toBeGreaterThan(0);
    expect(await generateGooglePostDrafts(later(60))).toBe(0); // déjà passé aujourd'hui
    await db
      .update(schema.googlePostSettings)
      .set({ lastGeneratedAt: null })
      .where(eq(schema.googlePostSettings.establishmentId, est1));
    expect(await generateGooglePostDrafts(later(90))).toBe(0); // créneau déjà pris : jamais de doublon
    expect(await db.select().from(G).where(eq(G.establishmentId, est1))).toHaveLength(1);
    expect(await audits(A.ctx.organizationId, "google_post.generate")).toHaveLength(1);
    // C16-206 : la semaine suivante, un seul message non lu, qui compte les deux.
    expect(await generateGooglePostDrafts(later(7 * 24 * 60))).toBe(1);
    const N = schema.notifications;
    const unread = await db
      .select({ title: N.title, href: N.href })
      .from(N)
      .where(
        and(
          eq(N.organizationId, A.ctx.organizationId),
          eq(N.userId, A.userId),
          eq(N.kind, "google_post_a_valider"),
          isNull(N.readAt),
        ),
      );
    expect(unread).toEqual([{ title: "2 actualités Google à valider", href: `/reputation/actualites?e=${est1}` }]);
    await db.delete(G).where(and(eq(G.establishmentId, est1), ne(G.id, p!.id)));
    // Un brouillon n'est jamais publié sans validation.
    await connectGoogle(A.ctx.organizationId, A.userId, [
      [est1, LOC1],
      [est2, LOC2],
    ]);
    await publishDueGooglePosts(later(26 * 60), "https://altair.test", db, fake);
    expect(posts()).toBe(0);
  });

  it("avec l'IA (transport simulé) : texte proposé, coût compté dans la dépense du mois ; sortie inutilisable : modèle", async () => {
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: null,
      provider: "anthropic",
      status: "connected",
      secretEnc: seal("sk-ant-test-0123456789abcdef"),
      publicConfig: { monthlyCapUsd: "20" },
    });
    const before = await aiMonthSpend(A.ctx.organizationId, new Date(), db);
    await addReview(
      A.ctx.organizationId,
      est2,
      A.userId,
      5,
      "Jean Valjean",
      "Une soirée parfaite, service attentionné et desserts incroyables.",
    );
    await saveGooglePostSettings(A.ctx, est2, SETTINGS, T);
    expect(await generateGooglePostDrafts(T)).toBe(1);
    const [p] = await db.select().from(G).where(eq(G.establishmentId, est2));
    expect(p).toMatchObject({ generator: "ia", status: "brouillon" });
    expect(p!.summary).toMatch(/^Bonne nouvelle chez La Brasserie/);
    expect(Number(p!.aiCostUsd)).toBeGreaterThan(0);
    expect(await aiMonthSpend(A.ctx.organizationId, new Date(), db)).not.toBe(before); // ligne créée maintenant : mois en cours
    // Régénération : sortie de l'IA inutilisable → modèle, coût de l'appel tout de même compté.
    await db
      .update(G)
      .set({ facts: { source: "avis", key: "x", rating: 5, excerpt: "Texte IA-INVALIDE pour le test" } })
      .where(eq(G.id, p!.id));
    expect((await regenerateSuggestion(A.ctx, p!.id, T)).generator).toBe("modele");
    expect((await postOf(p!.id)).rationale).toMatch(/inutilisable/);
    expect(Number((await postOf(p!.id)).aiCostUsd)).toBeGreaterThan(Number(p!.aiCostUsd));
    // Plafond atteint : modèle, sans appel.
    await db
      .update(IC)
      .set({ publicConfig: { monthlyCapUsd: "0" } })
      .where(and(eq(IC.organizationId, A.ctx.organizationId), eq(IC.provider, "anthropic")));
    await db
      .update(G)
      .set({ facts: { source: "avis", key: "x", rating: 5, excerpt: "Accueil chaleureux et service rapide" } })
      .where(eq(G.id, p!.id));
    expect((await regenerateSuggestion(A.ctx, p!.id, T)).generator).toBe("modele");
    expect((await postOf(p!.id)).rationale).toMatch(/plafond/);
    // Sans IA, « Régénérer » donne un autre texte à chaque fois ; un alcool cité est retenu, sans bouton (tour 54).
    const first = (await postOf(p!.id)).summary;
    await regenerateSuggestion(A.ctx, p!.id, T);
    expect((await postOf(p!.id)).summary).not.toBe(first);
    await db
      .update(G)
      .set({
        facts: { source: "meilleures_ventes", key: "v", items: ["Mojito", "Burger"] },
        ctaType: "BOOK",
        ctaUrl: "https://a.fr/r",
      })
      .where(eq(G.id, p!.id));
    await regenerateSuggestion(A.ctx, p!.id, T);
    expect(await postOf(p!.id)).toMatchObject({ status: "brouillon", ctaType: null, ctaUrl: null });
    expect((await postOf(p!.id)).lastError).toMatch(/alcool/);
    // Un autre texte sans alcool : plus rien à signaler.
    await db
      .update(G)
      .set({ facts: { source: "avis", key: "x", rating: 5, excerpt: "Accueil chaleureux et service rapide" } })
      .where(eq(G.id, p!.id));
    await regenerateSuggestion(A.ctx, p!.id, T);
    expect((await postOf(p!.id)).lastError).toBeNull();
    // Réécrite par un collègue depuis l'affichage : son texte n'est pas effacé (tour 56).
    await expect(regenerateSuggestion(A.ctx, p!.id, T, db, "ancienne")).rejects.toThrow(/changé entre-temps/);
    await expect(regenerateSuggestion(B.ctx, p!.id, T)).rejects.toThrow(/introuvable/);
  });

  it("mot interdit : bloquée, jamais publiée", async () => {
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: ["blanquette"] });
    const [p] = await db.select().from(G).where(eq(G.establishmentId, est1));
    await db
      .update(G)
      .set({
        facts: {
          source: "menu_du_jour",
          key: "m",
          day: "2026-12-02",
          dishes: ["Blanquette"],
          offers: [],
          visualId: null,
        },
      })
      .where(eq(G.id, p!.id));
    expect((await regenerateSuggestion(A.ctx, p!.id, T)).blocked).toEqual(["blanquette"]);
    expect(await postOf(p!.id)).toMatchObject({ status: "bloque", blockedWords: ["blanquette"] });
    await expect(approveGooglePost(A.ctx, p!.id, T)).rejects.toThrow();
    await expect(
      updateGooglePost(
        A.ctx,
        p!.id,
        MANUAL("2026-12-02T10:00", "Venez goûter notre blanquette maison ce mercredi."),
        T,
      ),
    ).rejects.toThrow(/mot interdit/);
    await updateGooglePost(
      A.ctx,
      p!.id,
      MANUAL("2026-12-02T10:00", "Venez goûter notre plat du jour maison ce mercredi."),
      T,
    );
    expect((await postOf(p!.id)).status).toBe("brouillon"); // jamais validée : redevient un brouillon
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: [] });
  });

  it("arrêt d'urgence : rien n'est préparé ni publié ; démonstration : rien n'est préparé", async () => {
    await db.update(schema.googlePostSettings).set({ lastGeneratedAt: null });
    await setPaused(A.ctx, true, "Test d'arrêt", T);
    expect(await generateGooglePostDrafts(later(24 * 60))).toBe(0);
    const r = await publishDueGooglePosts(later(24 * 60), null, db, throwing);
    expect(r.waiting + r.published + r.failed).toBe(0);
    await setPaused(A.ctx, false, null, T);
    expect(await db.select().from(G).where(eq(G.organizationId, D.ctx.organizationId))).toHaveLength(0);
  });
});

describe("validation et publication", () => {
  it("Google non relié (autre organisation) : en attente d'accès, aucun essai consommé, Google jamais appelé", async () => {
    const id = await createGooglePost(B.ctx, estB, MANUAL("2026-12-01T10:00"), T);
    const r = await publishDueGooglePosts(later(90), "https://altair.test", db, throwing);
    expect(r.waiting).toBe(1);
    expect(await postOf(id)).toMatchObject({ status: "planifie", attempts: 0, lastError: AWAITING_GOOGLE });
    // Application Google non déclarée sur le serveur : même chose.
    const cid = process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    const m = await createGooglePost(A.ctx, est1, MANUAL("2026-12-01T10:00"), T);
    await publishDueGooglePosts(later(90), "https://altair.test", db, throwing);
    expect(await postOf(m)).toMatchObject({ status: "planifie", attempts: 0, lastError: AWAITING_GOOGLE });
    process.env.GOOGLE_OAUTH_CLIENT_ID = cid;
    await cancelGooglePost(A.ctx, m, T);
  });

  it("hors 8 h – 22 h : rien ; puis validée, publiée une seule fois, auditée au nom de la personne", async () => {
    const id = await createGooglePost(
      A.ctx,
      est1,
      { ...MANUAL("2026-12-01T21:30"), ctaType: "BOOK", ctaUrl: "https://altair.test/reserver/abc" },
      T,
    );
    const night = new Date("2026-12-01T21:30:00Z"); // 22 h 30 à Paris
    expect((await publishDueGooglePosts(night, "https://altair.test", db, throwing)).outsideHours).toBe(true);
    const r = await publishDueGooglePosts(new Date("2026-12-01T20:45:00Z"), "https://altair.test", db, fake);
    expect(r.published).toBe(1);
    const p = await postOf(id);
    expect(p).toMatchObject({ status: "publie", attempts: 1, googleState: "LIVE", lastError: null });
    expect(p.googleName).toMatch(/^accounts\/1\/locations\/10\/localPosts\/p\d+$/);
    expect(posts()).toBe(1);
    await publishDueGooglePosts(new Date("2026-12-01T20:50:00Z"), "https://altair.test", db, fake);
    expect(posts()).toBe(1);
    const a = (await audits(A.ctx.organizationId, "google_post.publish")).find((x) => x.entityId === id)!;
    expect(a.userId).toBe(A.userId);
    // Image publique : seulement pour une actualité planifiée ou publiée, avec une image.
    expect(await readPublicGooglePostImage(p.publicToken)).toBeNull();
    expect(await readPublicGooglePostImage("../../etc/passwd")).toBeNull();
  });

  it("erreur passagère : nouvel essai 15 min après ; 5 essais au plus puis échec et alerte", async () => {
    const id = await createGooglePost(
      A.ctx,
      est1,
      MANUAL("2026-12-01T10:00", "Ce midi, plat du jour maison et dessert offert aux enfants."),
      T,
    );
    const t0 = later(90);
    failures.push(503);
    expect((await publishDueGooglePosts(t0, null, db, fake)).failed).toBe(1);
    let p = await postOf(id);
    expect(p).toMatchObject({ status: "echec", attempts: 1 });
    expect(p.nextAttemptAt!.getTime() - t0.getTime()).toBe(15 * 60_000);
    expect((await publishDueGooglePosts(later(5, t0), null, db, fake)).failed).toBe(0); // pas encore l'heure
    failures.push(503, 503, 503, 503);
    let at = t0;
    for (let i = 0; i < 4; i++) {
      at = new Date((await postOf(id)).nextAttemptAt!.getTime() + 1000);
      if (at.getTime() > new Date("2026-12-01T20:00:00Z").getTime()) at = new Date("2026-12-02T08:00:00Z");
      await publishDueGooglePosts(at, null, db, fake);
    }
    p = await postOf(id);
    expect(p).toMatchObject({ status: "echec", attempts: 5, nextAttemptAt: null });
    const alerts = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.title, "Échec de publication d'une actualité Google"),
        ),
      );
    expect(alerts.length).toBeGreaterThan(0);
    // Nouvel essai demandé par une personne : compteur remis à zéro, publiée.
    await retryGooglePost(A.ctx, id, new Date("2026-12-02T08:00:00Z"));
    expect((await publishDueGooglePosts(new Date("2026-12-02T08:01:00Z"), null, db, fake)).published).toBe(1);
  });

  it("accès API non accordé par Google (quota 0) : en attente 6 h, sans consommer d'essai", async () => {
    const id = await createGooglePost(
      A.ctx,
      est1,
      MANUAL("2026-12-02T10:00", "Nouveau : brunch le dimanche de 11 h à 15 h."),
      T,
    );
    failures.push(403);
    const at = new Date("2026-12-02T09:05:00Z");
    expect((await publishDueGooglePosts(at, null, db, fake)).waiting).toBeGreaterThanOrEqual(1);
    const p = await postOf(id);
    expect(p).toMatchObject({ status: "planifie", attempts: 0, lastError: AWAITING_API });
    expect(p.nextAttemptAt!.getTime() - at.getTime()).toBe(6 * 3_600_000);
    await cancelGooglePost(A.ctx, id, at);
  });

  it("écartée par erreur : « Remettre » la rend à valider, rien ne part sans un nouvel accord (C04-402)", async () => {
    const id = await createGooglePost(
      A.ctx,
      est1,
      MANUAL("2026-12-02T10:00", "Notre velouté de potimarron est là."),
      T,
    );
    await expect(restoreGooglePost(A.ctx, id, T)).rejects.toThrow(/déjà validée/);
    await cancelGooglePost(A.ctx, id, T);
    await expect(restoreGooglePost({ ...A.ctx, role: "viewer" }, id, T)).rejects.toThrow(PermissionDeniedError);
    // Heure passée depuis plus d'un jour, ou annulée par ALTAIR : le texte se reprend, elle ne se remet pas.
    await expect(restoreGooglePost(A.ctx, id, new Date("2026-12-03T10:00:00Z"))).rejects.toThrow(/Reprendre ce texte/);
    await db.update(G).set({ lastError: SETTINGS_RHYTHM_CHANGED }).where(eq(G.id, id));
    await expect(restoreGooglePost(A.ctx, id, T)).rejects.toThrow(/Reprendre ce texte/);
    await db.update(G).set({ lastError: "Annulée par une personne." }).where(eq(G.id, id));
    await restoreGooglePost(A.ctx, id, T);
    expect(await postOf(id)).toMatchObject({ status: "brouillon", approvedBy: null, lastError: null });
    const n = posts();
    await publishDueGooglePosts(new Date("2026-12-02T09:05:00Z"), null, db, fake);
    expect(posts()).toBe(n);
    await cancelGooglePost(A.ctx, id, T);
  });

  it("mot interdit ajouté après validation : bloquée juste avant l'envoi, rien publié", async () => {
    const id = await createGooglePost(
      A.ctx,
      est1,
      MANUAL("2026-12-02T11:00", "Venez découvrir notre soupe à l'oignon gratinée."),
      T,
    );
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: ["oignon"] });
    const n = posts();
    expect((await publishDueGooglePosts(new Date("2026-12-02T10:05:00Z"), null, db, fake)).blocked).toBe(1);
    expect(await postOf(id)).toMatchObject({ status: "bloque", attempts: 0, blockedWords: ["oignon"] });
    expect(posts()).toBe(n);
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: [] });
    await cancelGooglePost(A.ctx, id, T);
  });

  it("publication interrompue : retrouvée chez Google (aucun doublon), sinon nouvel essai", async () => {
    const at = new Date("2026-12-02T10:00:00Z");
    const a = await createGooglePost(
      A.ctx,
      est2,
      MANUAL("2026-12-02T09:00", "Actualité interrompue retrouvée chez Google."),
      T,
    );
    const b = await createGooglePost(
      A.ctx,
      est2,
      MANUAL("2026-12-02T09:00", "Actualité interrompue jamais arrivée chez Google."),
      T,
    );
    const claimed = new Date(at.getTime() - 60 * 60_000);
    await db
      .update(G)
      .set({ status: "publishing", attempts: 1, updatedAt: claimed })
      .where(inArray(G.id, [a, b]));
    store.set(LOC2, [
      {
        name: `${LOC2}/localPosts/x1`,
        // Espaces changés par Google : la même actualité quand même, jamais envoyée une seconde fois (appli MARKETING, tour 42).
        summary: "Actualité interrompue\u00a0retrouvée  chez Google.",
        createTime: new Date(claimed.getTime() + 1000).toISOString(),
      },
    ]);
    const n = posts();
    const r = await publishDueGooglePosts(at, null, db, fake);
    expect(r.reconciled).toBe(1);
    expect(await postOf(a)).toMatchObject({ status: "publie", googleName: `${LOC2}/localPosts/x1` });
    expect(await postOf(b)).toMatchObject({ status: "echec", attempts: 1 });
    expect(posts()).toBe(n);
    await publishDueGooglePosts(later(1, at), null, db, fake);
    expect(await postOf(b)).toMatchObject({ status: "publie", attempts: 2 });
    expect(posts()).toBe(n + 1);
  });

  it("C16-225 : alerte impossible à écrire, l'échec définitif n'est pas noté sans elle et la passe suivante la refait", async () => {
    const at = new Date("2026-12-02T10:00:00Z");
    const id = await createGooglePost(
      A.ctx,
      est2,
      MANUAL("2026-12-02T09:00", "Actualité interrompue au cinquième essai."),
      T,
    );
    await db
      .update(G)
      .set({ status: "publishing", attempts: 5, updatedAt: new Date(at.getTime() - 60 * 60_000) })
      .where(eq(G.id, id));
    const N = schema.notifications;
    const told = () =>
      db
        .select({ id: N.id })
        .from(N)
        .where(like(N.href, `/reputation/actualites/${id}%`));
    await db.execute(
      sql`alter table notifications add constraint panne_test check (title not like 'Échec de publication%') not valid`,
    );
    try {
      await publishDueGooglePosts(at, null, db, fake).catch(() => null);
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    expect((await postOf(id)).status).toBe("publishing");
    expect(await told()).toHaveLength(0);
    await publishDueGooglePosts(later(1, at), null, db, fake);
    expect(await postOf(id)).toMatchObject({ status: "echec", nextAttemptAt: null });
    expect((await told()).length).toBeGreaterThan(0);
    await cancelGooglePost(A.ctx, id, at);
  });

  it("envoi interrompu que Google ne laisse pas vérifier : après un jour, plus « en cours », une seule alerte", async () => {
    const at = new Date("2026-12-02T10:00:00Z");
    const id = await createGooglePost(
      A.ctx,
      est2,
      MANUAL("2026-12-02T09:00", "Actualité envoyée, puis droits retirés sur la fiche."),
      T,
    );
    await db
      .update(G)
      .set({ status: "publishing", attempts: 1, updatedAt: later(-60, at) })
      .where(eq(G.id, id));
    const refused: typeof fake = async (url, init) =>
      init.method === "GET" ? res(403, { error: { status: "PERMISSION_DENIED" } }) : fake(url, init);
    const n = posts();
    await publishDueGooglePosts(at, null, db, refused);
    expect((await postOf(id)).status).toBe("publishing");
    await publishDueGooglePosts(later(24 * 60, at), null, db, refused);
    await publishDueGooglePosts(later(25 * 60, at), null, db, refused);
    expect(await postOf(id)).toMatchObject({
      status: "expire",
      lastError: expect.stringMatching(/regardez votre fiche/),
    });
    expect(posts()).toBe(n);
    const told = await db
      .select({ title: schema.notifications.title, userId: schema.notifications.userId })
      .from(schema.notifications)
      .where(like(schema.notifications.href, `/reputation/actualites/${id}%`));
    expect(told.length).toBeGreaterThan(0);
    expect(new Set(told.map((x) => x.userId)).size).toBe(told.length);
  });

  it("Google ne répond pas pendant l'envoi : vérifié chez Google avant tout nouvel essai, jamais en double", async () => {
    const at = new Date("2026-12-02T10:00:00Z");
    const id = await createGooglePost(
      A.ctx,
      est2,
      MANUAL("2026-12-02T09:00", "Actualité créée, réponse de Google perdue."),
      T,
    );
    const n = posts();
    const lost: typeof fake = async (url, init) => {
      const r = await fake(url, init);
      if (init.method === "POST" && url.endsWith("/localPosts")) throw new Error("délai dépassé");
      return r;
    };
    await publishDueGooglePosts(at, null, db, lost);
    expect(await postOf(id)).toMatchObject({ status: "publishing", attempts: 1 });
    expect(posts()).toBe(n + 1);
    // Une heure plus tard : retrouvée chez Google, pas de second envoi.
    expect((await publishDueGooglePosts(later(60, at), null, db, fake)).reconciled).toBe(1);
    expect((await postOf(id)).status).toBe("publie");
    expect(posts()).toBe(n + 1);
  });

  it("démonstration : jamais d'appel à Google, même avec une actualité planifiée et un compte relié", async () => {
    const id = await createGooglePost(D.ctx, estD, MANUAL("2026-12-02T10:00"), T);
    await publishDueGooglePosts(new Date("2026-12-02T10:00:00Z"), null, db, throwing);
    expect(await postOf(id)).toMatchObject({ status: "planifie", attempts: 0 });
  });

  it("publication automatique activée : préparées puis publiées sans validation ; désactivée : redeviennent à valider", async () => {
    await setGooglePostAutopublish(A.ctx, est1, true, " publier automatiquement ", T);
    expect(await audits(A.ctx.organizationId, "google_post.autopublish_on")).toHaveLength(1);
    await saveGooglePostSettings(A.ctx, est1, { ...SETTINGS, weekdays: [5] }, T); // vendredi 4/12
    await addReview(
      A.ctx.organizationId,
      est1,
      A.userId,
      5,
      "Paul",
      "Excellent repas en famille, on reviendra très vite !",
      new Date("2026-12-02T12:00:00Z"),
    );
    const day = new Date("2026-12-03T08:00:00Z");
    expect(await generateGooglePostDrafts(day)).toBe(1);
    const [p] = await db
      .select()
      .from(G)
      .where(and(eq(G.establishmentId, est1), eq(G.scheduledFor, new Date("2026-12-04T09:00:00Z"))));
    expect(p).toMatchObject({ status: "planifie", approvedBy: null });
    // Désactivée avant le créneau : repasse à valider.
    await setGooglePostAutopublish(A.ctx, est1, false, null, day);
    expect(await postOf(p!.id)).toMatchObject({ status: "brouillon", nextAttemptAt: null });
    await setGooglePostAutopublish(A.ctx, est1, true, "PUBLIER AUTOMATIQUEMENT", day);
    // Annonce d'une fermeture retirée du calendrier depuis : retenue avec sa raison, jamais envoyée seule (C04-211).
    await db
      .update(G)
      .set({
        status: "planifie",
        nextAttemptAt: day,
        source: "horaires",
        sourceKey: "00000000-0000-4000-8000-000000000211",
        facts: { source: "horaires", day: "2026-12-10", until: null },
      })
      .where(eq(G.id, p!.id));
    expect((await publishDueGooglePosts(later(1, day), null, db, throwing)).published).toBe(0);
    expect(await postOf(p!.id)).toMatchObject({
      status: "brouillon",
      lastError: expect.stringMatching(/n'est plus dans le calendrier/),
    });
    // Fête ou avis dont l'équipe a parlé elle-même depuis la préparation : retenue aussi (C04-369).
    const [mine] = await db
      .insert(G)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est1,
        source: "manuel",
        generator: "humain",
        topicType: "STANDARD",
        summary: "Beaujolais nouveau ce soir ! « Excellent repas en famille, on reviendra très vite ! », dit Paul.",
        publicToken: "google-fictif-c04-369",
        scheduledFor: new Date("2026-12-02T18:00:00Z"),
        status: "publie",
      })
      .returning({ id: G.id });
    for (const again of [
      { source: "saison", sourceKey: "beaujolais-2026", facts: { source: "saison" } },
      { source: p!.source, sourceKey: p!.sourceKey, facts: p!.facts },
    ]) {
      await db
        .update(G)
        .set({ ...again, facts: again.facts as never, status: "planifie", nextAttemptAt: day, lastError: null })
        .where(eq(G.id, p!.id));
      expect((await publishDueGooglePosts(later(1, day), null, db, throwing)).published).toBe(0);
      expect(await postOf(p!.id)).toMatchObject({
        status: "brouillon",
        lastError: expect.stringMatching(/parlez déjà vous-même/),
      });
    }
    await db.delete(G).where(eq(G.id, mine!.id));
    // Photo retirée de la photothèque depuis : retenue aussi (C04-216).
    const [gone] = await db
      .insert(schema.mediaAssets)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est1,
        title: "Photo retirée",
        source: "upload",
        mime: "image/jpeg",
        data: Buffer.from("x"),
        size: 1,
        sha256: "c04-216",
        archivedAt: day,
      })
      .returning({ id: schema.mediaAssets.id });
    const kept = { source: p!.source, sourceKey: p!.sourceKey, facts: p!.facts };
    await db
      .update(G)
      .set({ ...kept, status: "planifie", nextAttemptAt: day, photoMediaId: gone!.id })
      .where(eq(G.id, p!.id));
    expect((await publishDueGooglePosts(later(1, day), null, db, throwing)).published).toBe(0);
    expect(await postOf(p!.id)).toMatchObject({
      status: "brouillon",
      lastError: expect.stringMatching(/photo a été retirée/),
    });
    await db.update(G).set({ photoMediaId: null }).where(eq(G.id, p!.id));
    await publishGooglePostNow(A.ctx, p!.id, day);
    // La raison qui la retenait ne reste pas affichée « en attente d'accès » (C04-376).
    expect((await postOf(p!.id)).lastError).toBeNull();
    const pub = await publishDueGooglePosts(later(1, day), null, db, fake);
    expect(pub.published).toBe(1);
    expect((await postOf(p!.id)).status).toBe("publie");
  });

  it("brouillon dont le créneau est passé : expiré, jamais publié en retard ; planifiée en attente d'accès depuis plus de 24 h : expirée aussi", async () => {
    const [d] = await db
      .select()
      .from(G)
      .where(and(eq(G.establishmentId, est2), eq(G.status, "brouillon")));
    const [waiting] = await db
      .select()
      .from(G)
      .where(and(eq(G.organizationId, B.ctx.organizationId), eq(G.status, "planifie")));
    expect(await expireGoogleDrafts(new Date("2026-12-02T09:01:00Z"))).toBeGreaterThanOrEqual(2);
    expect((await postOf(d!.id)).status).toBe("expire");
    expect(await postOf(waiting!.id)).toMatchObject({
      status: "expire",
      nextAttemptAt: null,
      lastError: expect.stringMatching(/24 h/),
    });
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.organizationId, B.ctx.organizationId));
    expect(notes.some((n) => /non publiée à temps/.test(n.title))).toBe(true);
  });
});

describe("fin de l'accès Google et isolation", () => {
  it("changement de fiche : actualités ouvertes de l'établissement annulées, publication automatique coupée", async () => {
    const open1 = await createGooglePost(
      A.ctx,
      est1,
      MANUAL("2026-12-10T10:00", "Soirée jazz jeudi soir, sur réservation."),
      T,
    );
    const open2 = await createGooglePost(
      A.ctx,
      est2,
      MANUAL("2026-12-10T10:00", "Soirée jazz jeudi soir, sur réservation."),
      T,
    );
    await setEstablishmentLocation(A.ctx, est1, null, T, db, throwing);
    expect(await postOf(open1)).toMatchObject({ status: "annule", lastError: "Établissement Google changé." });
    expect((await postOf(open2)).status).toBe("planifie");
    expect((await getGooglePostSettings(A.ctx, est1)).autopublish).toBe(false);
    const [audit] = await audits(A.ctx.organizationId, "google.location_set");
    expect(audit!.after).toMatchObject({ postsCancelled: 1, postAutopublishReset: 1 });
  });

  it("déconnexion du compte Google : toutes les actualités ouvertes annulées, historique publié gardé, autre organisation intacte", async () => {
    const open2 = (
      await db
        .select()
        .from(G)
        .where(and(eq(G.establishmentId, est2), eq(G.status, "planifie")))
    )[0]!;
    const published = (
      await db
        .select()
        .from(G)
        .where(and(eq(G.organizationId, A.ctx.organizationId), eq(G.status, "publie")))
    ).length;
    const r = await disconnectGoogleAccount(A.ctx, db, http);
    expect(r!.postsCancelled).toBeGreaterThanOrEqual(1);
    expect(await postOf(open2.id)).toMatchObject({ status: "annule", lastError: "Compte Google déconnecté." });
    expect(
      (
        await db
          .select()
          .from(G)
          .where(and(eq(G.organizationId, A.ctx.organizationId), eq(G.status, "publie")))
      ).length,
    ).toBe(published);
    expect(
      (
        await db
          .select()
          .from(G)
          .where(and(eq(G.organizationId, B.ctx.organizationId), eq(G.status, "annule")))
      ).length,
    ).toBe(0);
    expect((await getGooglePostSettings(A.ctx, est1)).enabled).toBe(true); // rythme et sources gardés
  });

  it("suppression de l'établissement : actualités et réglages comptés et libellés", async () => {
    const pv = await previewEstablishmentDeletion(A.ctx, est2);
    const items = pv.groups.flatMap((g) => g.items);
    expect(items.find((i) => i.table === "google_posts")).toMatchObject({
      label: "actualités Google prévues ou publiées",
    });
    expect(items.find((i) => i.table === "google_posts")!.count).toBeGreaterThan(0);
    expect(items.find((i) => i.table === "google_post_settings")).toMatchObject({
      label: "réglages des actualités Google",
      count: 1,
    });
  });

  it("hors du calendrier : prévues plus tard et publiées il y a longtemps restent visibles (tour 111)", async () => {
    const loin = await createGooglePost(A.ctx, est1, { ...MANUAL("2027-03-03T10:00"), summary: "Dans trois mois" }, T);
    const vieux = await createGooglePost(A.ctx, est1, { ...MANUAL("2027-03-04T10:00"), summary: "Déjà ancienne" }, T);
    await db
      .update(schema.googlePosts)
      .set({ status: "publie", scheduledFor: new Date("2026-06-01T10:00:00Z") })
      .where(eq(schema.googlePosts.id, vieux));
    const r = await googlePostsOutside(A.ctx, [est1], "2026-11-01", "2026-12-14");
    expect(r.later.map((p) => p.id)).toEqual([loin]);
    expect(r.older.map((p) => p.id)).toEqual([vieux]);
    // Expirée, annulée ou retirée : listée 30 jours, sauf si le calendrier la montre déjà (tour 114).
    await db
      .update(schema.googlePosts)
      .set({ status: "expire", scheduledFor: new Date("2026-11-29T10:00:00Z"), updatedAt: T })
      .where(eq(schema.googlePosts.id, vieux));
    const non = async (now: Date) =>
      (await googlePostsOutside(A.ctx, [est1], "2026-11-01", "2026-12-14", now)).dropped.map((p) => p.id);
    expect(await non(T)).toContain(vieux);
    expect(await non(new Date(T.getTime() + 31 * 86_400_000))).not.toContain(vieux);
    await db
      .update(schema.googlePosts)
      .set({ scheduledFor: new Date("2026-12-05T10:00:00Z") })
      .where(eq(schema.googlePosts.id, vieux));
    expect(await non(T)).not.toContain(vieux);
    // Le dernier jour du calendrier n'est pas répété.
    expect((await googlePostsOutside(A.ctx, [est1], "2026-11-01", "2027-03-03")).later).toEqual([]);
    await expect(googlePostsOutside(A.ctx, [estB], "2026-11-01", "2026-12-14")).rejects.toThrow();
    await db.delete(schema.googlePosts).where(inArray(schema.googlePosts.id, [loin, vieux]));
  });

  it("calendrier : seulement les établissements de l'organisation", async () => {
    expect(
      (await listGooglePosts(A.ctx, [est1, est2], "2026-11-30", "2026-12-31")).every(
        (p) => p.organizationId === A.ctx.organizationId,
      ),
    ).toBe(true);
    await expect(listGooglePosts(A.ctx, [estB], "2026-11-30", "2026-12-31")).rejects.toThrow();
  });
});

describe("garde-fous : rythme, désactivation, annulation pendant l'envoi, retard", () => {
  let C: Awaited<ReturnType<typeof makeTenant>>, estC: string;
  const LOC3 = "accounts/1/locations/30";
  const EVERY_DAY = {
    ...SETTINGS,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    srcSeasonal: false,
    postTime: "20:00",
    leadHours: 12,
    defaultCtaType: "CALL",
    defaultCtaUrl: null,
  };
  const onDay = async (day: string) =>
    (await db.select().from(G).where(eq(G.establishmentId, estC))).filter(
      (p) =>
        p.scheduledFor >= new Date(`${day}T00:00:00+01:00`) &&
        p.scheduledFor < new Date(new Date(`${day}T00:00:00+01:00`).getTime() + 86_400_000),
    );
  beforeAll(async () => {
    C = await makeTenant("Garde-fous", "owner", ["marketing"]);
    estC = (
      await createEstablishment(C.ctx, {
        companyId: (await createCompany(C.ctx, { legalName: "C SAS" })).id,
        name: "Le Comptoir",
      })
    ).id;
    await connectGoogle(C.ctx.organizationId, C.userId, [[estC, LOC3]]);
    await addReview(
      C.ctx.organizationId,
      estC,
      C.userId,
      5,
      "Zoé",
      "Un accueil formidable et une cuisine délicieuse, bravo à toute l'équipe !",
    );
  });

  it("préparation : 12 h avant un créneau de 20 h, la passe de 6 h prépare bien le brouillon (au moins 12 h avant)", async () => {
    await saveGooglePostSettings(C.ctx, estC, EVERY_DAY, T);
    const run = new Date("2026-12-03T05:05:00Z"); // jeudi 6 h 05 à Paris
    expect(await generateGooglePostDrafts(run)).toBe(1);
    const [p] = await onDay("2026-12-03");
    expect(p).toMatchObject({ status: "brouillon", scheduledFor: new Date("2026-12-03T19:00:00Z") });
    expect(p!.scheduledFor.getTime() - run.getTime()).toBeGreaterThanOrEqual(12 * 3_600_000);
  });

  it("changement de rythme : actualités non validées hors rythme annulées, jamais deux le même jour, brouillon déplacé non doublé", async () => {
    const at = new Date("2026-12-03T05:10:00Z");
    const [old] = await onDay("2026-12-03");
    expect(await saveGooglePostSettings(C.ctx, estC, { ...EVERY_DAY, postTime: "11:00" }, at)).toMatchObject({
      cancelled: 1,
    });
    expect(await postOf(old!.id)).toMatchObject({ status: "annule", lastError: SETTINGS_RHYTHM_CHANGED });
    await generateGooglePostDrafts(later(5, at));
    const live = (await onDay("2026-12-03")).filter((p) => p.status !== "annule");
    expect(live).toHaveLength(1);
    expect(live[0]!.scheduledFor).toEqual(new Date("2026-12-03T10:00:00Z"));
    // Une personne déplace le brouillon à 15 h : le créneau de 11 h n'est pas rempli de nouveau.
    await updateGooglePost(
      C.ctx,
      live[0]!.id,
      { ...MANUAL("2026-12-03T15:00", live[0]!.summary), ctaType: "CALL" },
      later(6, at),
    );
    await db
      .update(schema.googlePostSettings)
      .set({ lastGeneratedAt: null })
      .where(eq(schema.googlePostSettings.establishmentId, estC));
    await generateGooglePostDrafts(later(10, at));
    expect((await onDay("2026-12-03")).filter((p) => p.status !== "annule")).toHaveLength(1);
    // Réglage sans changement de rythme : le brouillon déplacé reste.
    await saveGooglePostSettings(C.ctx, estC, { ...EVERY_DAY, postTime: "11:00", language: "en" }, later(11, at));
    expect((await postOf(live[0]!.id)).status).toBe("brouillon");
  });

  it("préparation désactivée : une actualité automatique planifiée sans validation n'est jamais publiée", async () => {
    const at = new Date("2026-12-03T11:00:00Z");
    await setGooglePostAutopublish(C.ctx, estC, true, "PUBLIER AUTOMATIQUEMENT", at);
    const [p] = (await onDay("2026-12-03")).filter((x) => x.status === "brouillon");
    // Planifiée par la publication automatique, puis préparation coupée (sans passer par les réglages) : le planificateur la remet à valider.
    await db.update(G).set({ status: "planifie", nextAttemptAt: at }).where(eq(G.id, p!.id));
    await db
      .update(schema.googlePostSettings)
      .set({ enabled: false })
      .where(eq(schema.googlePostSettings.establishmentId, estC));
    const n = posts();
    await publishDueGooglePosts(later(1, at), null, db, fake);
    expect(await postOf(p!.id)).toMatchObject({ status: "brouillon", nextAttemptAt: null });
    expect(posts()).toBe(n);
    // Par les réglages : remise à valider immédiatement.
    await db
      .update(schema.googlePostSettings)
      .set({ enabled: true })
      .where(eq(schema.googlePostSettings.establishmentId, estC));
    await db
      .update(G)
      .set({ status: "planifie", nextAttemptAt: later(60, at) })
      .where(eq(G.id, p!.id));
    expect(
      await saveGooglePostSettings(
        C.ctx,
        estC,
        { ...EVERY_DAY, postTime: "11:00", language: "en", enabled: false },
        at,
      ),
    ).toMatchObject({ backToDraft: 1 });
    expect(await postOf(p!.id)).toMatchObject({
      status: "brouillon",
      nextAttemptAt: null,
      lastError: expect.stringMatching(/désactivée/),
    });
    await setGooglePostAutopublish(C.ctx, estC, false, null, at);
  });

  it("annulée pendant l'envoi (fiche changée) : reste annulée, jamais relancée", async () => {
    const at = new Date("2026-12-03T12:05:00Z");
    const id = await createGooglePost(
      C.ctx,
      estC,
      { ...MANUAL("2026-12-03T13:00", "Ce soir, concert acoustique en terrasse chauffée."), ctaType: "CALL" },
      T,
    );
    const cancelling: GoogleFetcher = async (url, init) => {
      if (init.method === "POST") {
        await db.update(G).set({ status: "annule", lastError: "Établissement Google changé." }).where(eq(G.id, id));
        return res(503, { error: { status: "UNAVAILABLE" } });
      }
      return fake(url, init);
    };
    await publishDueGooglePosts(at, null, db, cancelling);
    expect(await postOf(id)).toMatchObject({ status: "annule", lastError: "Établissement Google changé." });
    const a = (await audits(C.ctx.organizationId, "google_post.publish")).find((x) => x.entityId === id)!;
    expect(a.after).toMatchObject({ cancelledDuringSend: true });
  });

  it.each([
    ["panne 500", 500, "{}"],
    ["réponse illisible", 200, "<html>"],
  ])(
    "%s alors que l'actualité est créée : retrouvée chez Google, jamais envoyée deux fois",
    async (nom, status, corps) => {
      const at = new Date("2026-12-03T13:05:00Z");
      const id = await createGooglePost(
        C.ctx,
        estC,
        { ...MANUAL("2026-12-03T14:00", `Soirée jazz en salle, réservation conseillée (${nom}).`), ctaType: "CALL" },
        T,
      );
      let sends = 0;
      const lost: GoogleFetcher = async (url, init) => {
        const r = await fake(url, init);
        if (init.method !== "POST" || !url.endsWith("/localPosts")) return r;
        sends++;
        return { ...r, status, text: async () => corps };
      };
      await publishDueGooglePosts(at, null, db, lost);
      expect((await postOf(id)).status).toBe("publishing");
      await publishDueGooglePosts(later(40, at), null, db, lost);
      expect(await postOf(id)).toMatchObject({ status: "publie", googleName: expect.stringContaining("/localPosts/") });
      expect(sends).toBe(1);
    },
  );

  it("jamais de contenu périmé : 24 h de retard ou jour passé (menu du jour) : expirée ; 403 droits insuffisants : échec et alerte", async () => {
    const late = await createGooglePost(
      C.ctx,
      estC,
      { ...MANUAL("2026-12-04T12:00", "Nouvelle carte des vins à découvrir dès vendredi."), ctaType: "CALL" },
      T,
    );
    const menu = await createGooglePost(
      C.ctx,
      estC,
      { ...MANUAL("2026-12-04T21:00", "Au menu ce soir : velouté de potimarron et tarte fine."), ctaType: "CALL" },
      T,
    );
    await db
      .update(G)
      .set({
        facts: {
          source: "menu_du_jour",
          key: "m-c",
          day: "2026-12-04",
          dishes: ["Velouté"],
          offers: [],
          visualId: null,
        },
        lastError: AWAITING_API,
      })
      .where(eq(G.id, menu));
    await expireGoogleDrafts(new Date("2026-12-05T07:30:00Z")); // 8 h 30 le lendemain : menu périmé, l'autre a moins de 24 h de retard
    expect((await postOf(menu)).status).toBe("expire");
    expect((await postOf(late)).status).toBe("planifie");
    await expireGoogleDrafts(new Date("2026-12-05T11:30:00Z"));
    expect((await postOf(late)).status).toBe("expire");
    await expect(retryGooglePost(C.ctx, late, new Date("2026-12-05T11:31:00Z"))).rejects.toThrow();
    // 403 « droits insuffisants » : pas une attente sans fin.
    const id = await createGooglePost(
      C.ctx,
      estC,
      { ...MANUAL("2026-12-05T13:00", "Brunch de saison ce samedi, réservez votre table."), ctaType: "CALL" },
      T,
    );
    failures.push(4031);
    expect((await publishDueGooglePosts(new Date("2026-12-05T12:01:00Z"), null, db, fake)).failed).toBe(1);
    expect(await postOf(id)).toMatchObject({
      status: "echec",
      nextAttemptAt: null,
      lastError: expect.stringMatching(/droits insuffisants/),
    });
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.organizationId, C.ctx.organizationId));
    expect(notes.some((x) => x.title === "Échec de publication d'une actualité Google")).toBe(true);
    expect(notes.some((x) => /non publiée/.test(x.title))).toBe(true);
  });

  it("fiche introuvable chez Google : l'actualité attend sans perdre d'essai ; un échec définitif n'alerte pas deux fois", async () => {
    const at = new Date("2026-12-06T10:00:00Z");
    const id = await createGooglePost(C.ctx, estC, MANUAL("2026-12-06T10:00", "Soirée jazz tous les jeudis."), T);
    failures.push(404);
    await publishDueGooglePosts(at, null, db, fake);
    expect(await postOf(id)).toMatchObject({
      status: "planifie",
      attempts: 0,
      lastError: expect.stringMatching(/^En/),
    });
    await publishDueGooglePosts(later(6 * 60, at), null, db, fake);
    expect((await postOf(id)).status).toBe("publie");
    const ko = await createGooglePost(C.ctx, estC, MANUAL("2026-12-06T10:00", "Nouvelle terrasse chauffée."), T);
    failures.push(4031);
    await publishDueGooglePosts(at, null, db, fake);
    const late = async () =>
      (
        await db
          .select({ t: schema.notifications.title })
          .from(schema.notifications)
          .where(eq(schema.notifications.organizationId, C.ctx.organizationId))
      ).filter((x) => /non publiée/.test(x.t)).length;
    const before = await late();
    await expireGoogleDrafts(later(26 * 60, at));
    expect(await postOf(ko)).toMatchObject({
      status: "expire",
      lastError: expect.stringMatching(/droits insuffisants/),
    });
    expect(await late()).toBe(before);
    // L'alerte d'échec reste visible, elle n'est pas réglée toute seule.
    await settleSolvedAlerts(db);
    const kept = await db
      .select({ readAt: schema.notifications.readAt })
      .from(schema.notifications)
      .where(like(schema.notifications.href, `/reputation/actualites/${ko}%`));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((x) => x.readAt === null)).toBe(true);
  });
});

describe("double clic (tour 6 Marketing)", () => {
  it("la même actualité enregistrée deux fois de suite n'est prévue qu'une fois", async () => {
    const input = {
      ...MANUAL("2026-12-04T10:00"),
      summary: "Nouvelle carte d'hiver : soupe à l'oignon et pot-au-feu.",
    };
    const first = await createGooglePost(A.ctx, est1, input, T);
    await expect(createGooglePost(A.ctx, est1, input, T)).rejects.toThrow(/déjà prévue/);
    const n = await db
      .select({ id: schema.googlePosts.id })
      .from(schema.googlePosts)
      .where(and(eq(schema.googlePosts.establishmentId, est1), eq(schema.googlePosts.summary, input.summary)));
    expect(n.map((r) => r.id)).toEqual([first]);
    // Partie entre-temps, réponse perdue par le réseau (appli MARKETING, tour 28) : pas de seconde actualité en ligne.
    await db.update(schema.googlePosts).set({ status: "publie" }).where(eq(schema.googlePosts.id, first));
    await expect(createGooglePost(A.ctx, est1, input, T)).rejects.toThrow(/déjà partie/);
  });
});

describe("audit 360°, lot 8 : dates et suggestions", () => {
  let E: Awaited<ReturnType<typeof makeTenant>>, est: string;
  const X = schema.reservationExceptions;
  const NOW = new Date("2027-03-01T08:00:00Z");
  beforeAll(async () => {
    E = await makeTenant("Lot 8", "owner", ["marketing"]);
    const co = await createCompany(E.ctx, { legalName: "E SAS" });
    est = (await createEstablishment(E.ctx, { companyId: co.id, name: "La Table" })).id;
    await connectGoogle(E.ctx.organizationId, E.userId, [[est, "accounts/1/locations/88"]]);
  });
  const close = (day: string, more = {}) =>
    db.insert(X).values({
      organizationId: E.ctx.organizationId,
      establishmentId: est,
      day,
      closed: true,
      note: "dégât des eaux",
      createdBy: E.userId,
      ...more,
    });

  it("date impossible et événement déjà terminé : refusés à l'enregistrement", async () => {
    await expect(createGooglePost(E.ctx, est, MANUAL("2027-04-31T10:00"), NOW)).rejects.toThrow(/date/i);
    const ev = {
      ...MANUAL("2027-03-20T10:00"),
      topicType: "EVENT",
      eventTitle: "Soirée jazz",
      eventStartDate: "2027-03-12",
      eventEndDate: "2027-03-12",
    };
    await expect(createGooglePost(E.ctx, est, ev, NOW)).rejects.toThrow(/sera terminé avant la publication/);
    await expect(createGooglePost(E.ctx, est, { ...ev, scheduledFor: "2027-03-10T10:00" }, NOW)).resolves.toBeTruthy();
    // Fini à 14 h, publication à 18 h le même jour (C21-240).
    // Autre texte : le même, enregistré « à l'instant », est refusé quand l'horloge réelle dépasse NOW (tour 95).
    const midi = {
      ...ev,
      summary: "Déjeuner jazz ce vendredi en terrasse.",
      eventStartTime: "11:00",
      eventEndTime: "14:00",
    };
    await expect(createGooglePost(E.ctx, est, { ...midi, scheduledFor: "2027-03-12T18:00" }, NOW)).rejects.toThrow(
      /sera terminé avant la publication/,
    );
    await expect(
      createGooglePost(E.ctx, est, { ...midi, scheduledFor: "2027-03-12T09:00" }, NOW),
    ).resolves.toBeTruthy();
  });

  it("heure où Google ne reçoit rien : refusée à l'enregistrement et au déplacement (C04-378)", async () => {
    const soir = MANUAL("2027-04-02T22:30", "Ce soir, concert dès 23 h.");
    await expect(createGooglePost(E.ctx, est, soir, NOW)).rejects.toThrow(/entre 8 h et 22 h/);
    await expect(createGooglePost(E.ctx, est, { ...soir, scheduledFor: "2027-04-02T07:59" }, NOW)).rejects.toThrow(
      /entre 8 h et 22 h/,
    );
    const id = await createGooglePost(E.ctx, est, { ...soir, scheduledFor: "2027-04-02T21:59" }, NOW);
    await expect(updateGooglePost(E.ctx, id, soir, NOW)).rejects.toThrow(/entre 8 h et 22 h/);
    // Ancienne actualité déjà prévue la nuit : son texte se corrige sans devoir changer l'heure.
    await db
      .update(schema.googlePosts)
      .set({ scheduledFor: new Date("2027-04-02T20:30:00Z") })
      .where(eq(schema.googlePosts.id, id));
    await expect(updateGooglePost(E.ctx, id, { ...soir, summary: "Concert ce soir." }, NOW)).resolves.toBeUndefined();
  });

  it("fermeture de plusieurs jours : une seule actualité, sans la raison ; avis importé ancien ignoré", async () => {
    for (const d of ["2027-03-09", "2027-03-10", "2027-03-11"]) await close(d);
    await db.insert(schema.reviews).values({
      organizationId: E.ctx.organizationId,
      establishmentId: est,
      source: "google",
      reviewedOn: "2023-05-01",
      rating: 5,
      author: "Léa",
      text: "Un accueil formidable et une cuisine délicieuse, bravo à toute l'équipe !",
      fingerprint: "f-lot8",
      createdBy: E.userId,
      createdAt: NOW,
    });
    await saveGooglePostSettings(
      E.ctx,
      est,
      {
        ...SETTINGS,
        srcMenu: false,
        srcEvents: false,
        srcSeasonal: false,
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        leadHours: 72,
      },
      NOW,
    );
    await generateGooglePostDrafts(NOW);
    await generateGooglePostDrafts(new Date("2027-03-02T08:00:00Z"));
    const rows = await db
      .select()
      .from(G)
      .where(and(eq(G.establishmentId, est), ne(G.source, "manuel")));
    expect(rows.map((r) => r.source)).toEqual(["horaires"]);
    expect(rows[0]!.summary).toMatch(/fermeture exceptionnelle du mardi 9 mars au jeudi 11 mars/);
    expect(rows[0]!.summary).not.toMatch(/dégât/i);
  });

  it("suggestion déplacée après le jour annoncé : texte à revoir, puis libérée de cette limite", async () => {
    const [p] = await db
      .select()
      .from(G)
      .where(and(eq(G.establishmentId, est), eq(G.source, "horaires")));
    const same = MANUAL("2027-03-15T10:00", p!.summary);
    await expect(updateGooglePost(E.ctx, p!.id, same, NOW)).rejects.toThrow(/modifiez aussi le texte/);
    await updateGooglePost(
      E.ctx,
      p!.id,
      MANUAL("2027-03-15T10:00", "Nous sommes de retour, à très vite à table !"),
      NOW,
    );
    expect((await postOf(p!.id)).facts).toBeNull();
    await expireGoogleDrafts(new Date("2027-03-14T10:00:00Z"));
    expect((await postOf(p!.id)).status).not.toBe("expire");
  });

  it("en ligne chez Google mais non enregistrée : jamais renvoyée, retrouvée ensuite ; les autres partent quand même", async () => {
    await db
      .update(schema.googlePostSettings)
      .set({ enabled: false })
      .where(eq(schema.googlePostSettings.establishmentId, est));
    await db.delete(G).where(eq(G.establishmentId, est));
    const a = await createGooglePost(E.ctx, est, MANUAL("2027-03-01T10:00", "Première actualité de la semaine."), NOW);
    const b = await createGooglePost(E.ctx, est, MANUAL("2027-03-01T10:05", "Deuxième actualité de la semaine."), NOW);
    let sent = 0;
    // La base refuse l'enregistrement après l'envoi réussi.
    const broken: GoogleFetcher = async (url, init) => {
      const r = await fake(url, init);
      if (init.method !== "POST" || ++sent > 1) return r;
      const body = JSON.parse(await r.text()) as object;
      return res(200, { ...body, searchUrl: "https://g.test/panne" });
    };
    // Le faux Google date ses actualités de l'horloge : elle est mise au jour de l'essai (tour 95).
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-01T09:10:00Z") });
    const send = () => publishDueGooglePosts(new Date("2027-03-01T09:10:00Z"), null, db, broken);
    const out = await avecPanneBase("google_posts", "search_url", "https://g.test/panne", send).finally(() =>
      vi.useRealTimers(),
    );
    expect(out).toMatchObject({ published: 1, failed: 1 });
    expect((await postOf(a)).status).toBe("publishing");
    expect((await postOf(b)).status).toBe("publie");
    await db
      .update(G)
      .set({ updatedAt: new Date("2027-03-01T09:10:00Z") })
      .where(eq(G.id, a));
    const again = await publishDueGooglePosts(new Date("2027-03-01T09:50:00Z"), null, db, fake);
    expect(again).toMatchObject({ reconciled: 1 });
    expect(await postOf(a)).toMatchObject({ status: "publie", lastError: null });
    const online = (store.get("accounts/1/locations/88") ?? []).map((x) => x.summary);
    expect(online.filter((x) => x === "Première actualité de la semaine.")).toHaveLength(1);
  });
});

describe("audit 360°, tour 14 : une actualité rendue à une personne peut encore être corrigée", () => {
  let F: Awaited<ReturnType<typeof makeTenant>>, est: string;
  const DAY = new Date("2026-02-03T08:00:00Z"); // mardi, 9 h à Paris
  const after = (min: number) => new Date(Date.parse("2026-02-03T10:00:00Z") + min * 60_000); // créneau : 11 h à Paris
  const bell = async (title: RegExp) =>
    (
      await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, F.ctx.organizationId))
    ).filter((n) => title.test(n.title));
  beforeAll(async () => {
    F = await makeTenant("Tour 14", "owner", ["marketing"]);
    const co = await createCompany(F.ctx, { legalName: "F SAS" });
    est = (await createEstablishment(F.ctx, { companyId: co.id, name: "Le Zinc" })).id;
    await connectGoogle(F.ctx.organizationId, F.userId, [[est, "accounts/1/locations/99"]]);
  });

  it("accès arrêté : ni publiée ni expirée en silence ; à la réouverture elle expire, avec son alerte (C16-168)", async () => {
    const id = await createGooglePost(F.ctx, est, MANUAL("2026-02-03T11:00", "Notre velouté est là."), DAY);
    await accesArrete(F.ctx.organizationId, true);
    expect((await publishDueGooglePosts(after(1), null, db, fake)).published).toBe(0);
    await expireGoogleDrafts(after(25 * 60));
    expect((await postOf(id)).status).toBe("planifie");
    await accesArrete(F.ctx.organizationId, false);
    await expireGoogleDrafts(after(25 * 60));
    expect((await postOf(id)).status).toBe("expire");
    expect(await bell(/à temps/)).toHaveLength(1);
    await db.delete(schema.notifications).where(eq(schema.notifications.organizationId, F.ctx.organizationId));
  });

  it("bloquée à l'heure de l'envoi : encore corrigeable au passage suivant, expirée après 24 h sans accuser Google", async () => {
    const id = await createGooglePost(F.ctx, est, MANUAL("2026-02-03T11:00", "Notre soupe à l'oignon est là."), DAY);
    await saveReputationPolicy(F.ctx, { establishmentId: null, forbiddenWords: ["oignon"] });
    expect((await publishDueGooglePosts(after(1), null, db, fake)).blocked).toBe(1);
    await saveReputationPolicy(F.ctx, { establishmentId: null, forbiddenWords: [] });
    await expireGoogleDrafts(after(15));
    expect((await postOf(id)).status).toBe("bloque");
    await expireGoogleDrafts(after(25 * 60));
    expect((await postOf(id)).status).toBe("expire");
    expect(await bell(/à temps/)).toHaveLength(0);
  });

  it("validée par une personne partie : l'équipe est prévenue et l'actualité reste à valider", async () => {
    const id = await createGooglePost(F.ctx, est, MANUAL("2026-02-03T11:00", "Le plat du jour vous attend."), DAY);
    const n = posts();
    // La personne n'a plus accès aux avis.
    const other = await makeTenant("Tour 14 bis", "owner", ["marketing"]);
    await db.update(G).set({ approvedBy: other.userId }).where(eq(G.id, id));
    await publishDueGooglePosts(after(1), null, db, fake);
    expect(posts()).toBe(n);
    expect(await postOf(id)).toMatchObject({ status: "brouillon", approvedBy: null });
    expect(await bell(/à valider de nouveau/)).toHaveLength(1);
    await expireGoogleDrafts(after(15));
    expect((await postOf(id)).status).toBe("brouillon");
  });

  it("réglages enregistrés par une personne partie : une seule alerte, et la page le dit", async () => {
    await saveGooglePostSettings(F.ctx, est, { ...SETTINGS, weekdays: [1, 2, 3, 4, 5, 6, 7] }, DAY);
    expect((await getGooglePostSettings(F.ctx, est)).preparationStopped).toBe(false);
    const other = await makeTenant("Tour 14 ter", "owner", ["marketing"]);
    const S = schema.googlePostSettings;
    await db.update(S).set({ updatedBy: other.userId }).where(eq(S.establishmentId, est));
    expect((await getGooglePostSettings(F.ctx, est)).preparationStopped).toBe(true);
    await generateGooglePostDrafts(new Date("2026-02-04T08:00:00Z"));
    await generateGooglePostDrafts(new Date("2026-02-05T08:00:00Z"));
    expect(await bell(/plus rien ne se prépare/)).toHaveLength(1);
  });
});

describe("audit 360°, tour 69 : préparation en panne", () => {
  it("nouvel essai une heure plus tard, pas à chaque passage ; tout de suite si les réglages changent", async () => {
    const P = await makeTenant("Tour 69", "owner", ["marketing"]);
    const co = await createCompany(P.ctx, { legalName: "P SAS" });
    const est = (await createEstablishment(P.ctx, { companyId: co.id, name: "Le Pic" })).id;
    // Mardi 30 juin 2026 : la fermeture du 2 juillet est à annoncer.
    const at = (min: number) => new Date(Date.parse("2026-06-30T07:00:00Z") + min * 60_000);
    await db.insert(schema.reservationExceptions).values({
      organizationId: P.ctx.organizationId,
      establishmentId: est,
      day: "2026-07-02",
      closed: true,
      createdBy: P.userId,
    });
    await saveGooglePostSettings(P.ctx, est, SETTINGS, at(0));
    let tries = 0;
    const broken = new Proxy(db, {
      get(t, k) {
        if (k === "transaction")
          return async () => {
            tries++;
            throw new Error("panne d'essai");
          };
        const v = Reflect.get(t, k);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // L'échec est rendu à la passe, qui le signale à la supervision (C04-412).
    await expect(generateGooglePostDrafts(at(1), broken)).rejects.toThrow("en échec");
    // Les restaurants des autres essais tombent en panne aussi : seul compte le nombre d'essais de plus.
    const once = tries;
    expect(once).toBeGreaterThan(0);
    await expect(generateGooglePostDrafts(at(2), broken)).rejects.toThrow("en échec");
    expect(tries).toBe(once);
    await expect(generateGooglePostDrafts(at(62), broken)).rejects.toThrow("en échec");
    expect(tries).toBe(2 * once);
    log.mockRestore();
    await saveGooglePostSettings(P.ctx, est, SETTINGS, at(63));
    await generateGooglePostDrafts(at(64), db, chacun("essai"));
    expect(await db.select().from(G).where(eq(G.establishmentId, est))).toHaveLength(1);
  });
});
