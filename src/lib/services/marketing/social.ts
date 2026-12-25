/**
 * Réseaux sociaux : publication planifiée sur Instagram et Facebook à partir des visuels du Studio.
 * - Calendrier des publications (programmées à la main ou générées automatiquement), validation, annulation, nouvel essai.
 * - Génération automatique (désactivée par défaut, par établissement) : menu du jour enregistré dans le Studio, nouveaux
 *   visuels Événement, fermetures exceptionnelles du calendrier des réservations, beaux avis clients.
 * - Publication par l'API Graph de Meta, seulement si la connexion de l'établissement est vérifiée. Sans accès Meta
 *   (cas actuel), rien n'est publié : la publication reste « planifiée, en attente d'accès » pendant 24 h, puis passe en
 *   échec : elle ne part jamais avec des jours de retard.
 * - Statistiques lues chez Meta (Figures ; « Donnée manquante » tant que rien n'est lu).
 * Droits : `marketing.view` (voir), `marketing.manage` (programmer, valider, régler), `connect.manage` (connexion Meta).
 * Aucune publication pour une organisation de démonstration ou suspendue.
 */
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, lt, gt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import {
  DEFAULT_BRAND_COLORS,
  isFont,
  missingFields,
  parseContent,
  isTemplate,
  formatOf,
  type Brand,
  type StudioContent,
  type StudioTemplate,
} from "@/lib/studio/rules";
import {
  EDITABLE_STATUSES,
  MAX_ATTEMPTS,
  SOCIAL_SOURCES,
  addDaysIso,
  captionProblems,
  isHHMM,
  isNetwork,
  isPostKind,
  isPostableFormat,
  isRenderFormat,
  imageLooksWhole,
  mediaCountProblem,
  nextSlot,
  parisDay,
  parisInstant,
  parisTime,
  parseHashtags,
  pngSize,
  statFigures,
  withHashtags,
  type PostKind,
  type SocialNetwork,
  type SocialSource,
  type SocialStatus,
} from "@/lib/social/rules";
import {
  MetaError,
  UNCERTAIN,
  exchangeMetaCode,
  facebookStats,
  instagramProfile,
  instagramStats,
  listMetaPages,
  metaLoginUrl,
  publishFacebook,
  publishFacebookVideo,
  publishInstagram,
  publishInstagramReel,
  REEL_EXPIRE,
  REEL_ILLISIBLE,
  readPageInfo,
  readPageRatings,
  updatePageInfo,
  verifyPage,
  type MetaConnection,
  type MetaFetcher,
  type MetaPage,
  type PageHours,
  type PageRecommendation,
} from "@/lib/social/meta";
import { photoSubject } from "@/lib/google-posts/rules";
import { DAYS, DAY_LABELS, type Day, type WeekHours } from "@/lib/google/fiche-edit";
import { renderVisualPng } from "@/lib/social/render";
import { CHANGE_AVANT_ENVOI, CHANGE_AVANT_SAISIE, versionPublication } from "@/lib/marketing/version-vue";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { notify } from "@/lib/services/core/feedback";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { loadImageSafe } from "@/lib/images/safe-image";
import { requireEstablishment } from "@/lib/services/core/scope";
import { postWarningsUnchecked } from "@/lib/services/marketing/social-insights";
import { DomainError, raisonLisible } from "@/lib/errors";
import { chacun } from "@/lib/ops/chacun";
import { logged } from "@/lib/fallback";
import { readyVideo } from "@/lib/services/marketing/social-video";
import { sansFichiers } from "@/lib/db/sans-fichiers";

export class SocialError extends DomainError {}
export const META_PROVIDER = "meta";
export const MAX_POST_IMAGE_BYTES = 8 * 1024 * 1024;
const S = schema.socialSettings,
  P = schema.socialPosts,
  V = schema.studioVisuals,
  IC = schema.integrationConnections,
  M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const newToken = () => randomBytes(24).toString("base64url");
/** Conteneur d'un reel Instagram en préparation, gardé dans `external` entre deux passages (v0.637). */
const REEL_CONTAINER = "instagram_reel_container";
/** Légende du conteneur : Instagram la garde telle quelle, une correction faite ensuite n'y entre jamais (C12-059). */
const empreinte = (legende: string) => createHash("sha256").update(legende).digest("hex").slice(0, 16);
/**
 * Réseau en cours d'envoi, noté avant l'appel à Meta (C12-051) : si le serveur s'arrête avant la réponse (mise à jour du
 * site, coupure), la publication est peut-être en ligne. Elle n'est alors jamais renvoyée seule : la personne vérifie.
 */
const SENDING = "envoi_en_cours";
/** Au-delà, l'envoi noté a été interrompu ; en deçà, il est peut-être encore en route. */
const SENDING_MINUTES = 15;
/**
 * Réseau où la publication est peut-être déjà en ligne (envoi interrompu ou réponse perdue), gardé d'une passe à l'autre
 * (C12-054) : seul un nouvel essai demandé par une personne le lève.
 */
const doute = (n: string) => `incertain_${n}`;
const SANS_DOUTE = sql`${P.external} - ${SENDING}::text - ${doute("facebook")}::text - ${doute("instagram")}::text`;
const EN_DOUTE = sql`${P.external} ?| ARRAY[${SENDING}, ${doute("facebook")}, ${doute("instagram")}]::text[]`;
/** Photos acceptées depuis la photothèque (converties en JPEG pour Instagram). */
const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];

/* ──────────────── Réglages ──────────────── */

const hhmm = (label: string) => z.string().trim().refine(isHHMM, `${label} : heure invalide (HH:MM)`);
export const settingsSchema = z.object({
  networks: z
    .array(z.string())
    .transform((a) => [...new Set(a)])
    .refine((a) => a.length > 0 && a.every(isNetwork), "Choisissez au moins un réseau"),
  requireApproval: z.boolean(),
  autoMenu: z.boolean(),
  menuTime: hhmm("Menu du jour"),
  autoEvents: z.boolean(),
  eventTime: hhmm("Événements"),
  closureDaysBefore: z.coerce.number().int().min(0, "Entre 0 et 14 jours").max(14, "Entre 0 et 14 jours"),
  autoReviews: z.boolean(),
  reviewMinRating: z.coerce.number().int().min(4, "Note minimale : 4 ou 5").max(5, "Note minimale : 4 ou 5"),
  reviewTime: hhmm("Avis"),
  hashtags: z
    .string()
    .trim()
    .max(500, "Hashtags : 500 caractères au plus")
    .optional()
    .nullable()
    .transform((v) => v || null),
  maxPostsPerDay: z.coerce
    .number()
    .int()
    .min(1, "Publications par jour : de 1 à 5")
    .max(5, "Publications par jour : de 1 à 5")
    .optional()
    .default(2),
  repeatDays: z.coerce
    .number()
    .int()
    .min(0, "Écart entre deux publications du même sujet : de 0 à 90 jours")
    .max(90, "Écart entre deux publications du même sujet : de 0 à 90 jours")
    .optional()
    .default(14),
  autoBestTimes: z.boolean().optional().default(false),
  autoPhotos: z.boolean().optional().default(false),
  photosPerWeek: z.coerce
    .number()
    .int()
    .min(1, "Photos par semaine : de 1 à 7")
    .max(7, "Photos par semaine : de 1 à 7")
    .optional()
    .default(3),
  photoTime: hhmm("Photos").optional().default("12:00"),
});
export type SocialSettingsInput = z.input<typeof settingsSchema>;
export const DEFAULT_SOCIAL_SETTINGS = {
  networks: ["instagram", "facebook"],
  requireApproval: true,
  autoMenu: false,
  menuTime: "11:00",
  autoEvents: false,
  eventTime: "18:00",
  closureDaysBefore: 3,
  autoReviews: false,
  reviewMinRating: 5,
  reviewTime: "17:30",
  hashtags: null as string | null,
  maxPostsPerDay: 2,
  repeatDays: 14,
  autoBestTimes: false,
  autoPhotos: false,
  photosPerWeek: 3,
  photoTime: "12:00",
};

export async function getSocialSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select()
    .from(S)
    .where(and(eq(S.establishmentId, e.id), eq(S.organizationId, ctx.organizationId)));
  if (!r) return { configured: false, ...DEFAULT_SOCIAL_SETTINGS };
  return {
    configured: true,
    networks: r.networks,
    requireApproval: r.requireApproval,
    autoMenu: r.autoMenu,
    menuTime: r.menuTime,
    autoEvents: r.autoEvents,
    eventTime: r.eventTime,
    closureDaysBefore: r.closureDaysBefore,
    autoReviews: r.autoReviews,
    reviewMinRating: r.reviewMinRating,
    reviewTime: r.reviewTime,
    hashtags: r.hashtags,
    maxPostsPerDay: r.maxPostsPerDay,
    repeatDays: r.repeatDays,
    autoBestTimes: r.autoBestTimes,
    autoPhotos: r.autoPhotos,
    photosPerWeek: r.photosPerWeek,
    photoTime: r.photoTime,
  };
}

export async function saveSocialSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: SocialSettingsInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const v = settingsSchema.parse(input);
  const values = { ...v, updatedBy: ctx.userId, updatedAt: new Date() };
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `reseaux-reglages:${e.id}`);
    await tx
      .insert(S)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: S.establishmentId, set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.settings_save",
      entityType: "establishment",
      entityId: e.id,
      after: v,
    });
  });
}

/**
 * Change une partie des réglages, relus sous verrou : les autres gardent la valeur enregistrée entre-temps, comme
 * « Publier seulement après accord » coché par un collègue au même instant (C07-086). `null` : rien à changer.
 */
export async function changeSocialSettings(
  ctx: AccessContext,
  establishmentId: string,
  change: (cur: Awaited<ReturnType<typeof getSocialSettings>>) => Partial<SocialSettingsInput> | null,
  dbx: DB = defaultDb,
): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (t) => {
    const tx = t as unknown as DB;
    await unSeulGeste(t, `reseaux-reglages:${establishmentId}`);
    const cur = await getSocialSettings(ctx, establishmentId, tx);
    const part = change(cur);
    if (part) await saveSocialSettings(ctx, establishmentId, { ...cur, ...part }, tx);
  });
}

/**
 * Réseaux et hashtags choisis en programmant une photo ou une vidéo, gardés pour la prochaine fois (Jonas, 18/12).
 * `hashtags` null : le champ n'était pas à l'écran, rien n'est changé. La publication est déjà programmée : un échec ici
 * est journalisé et n'est jamais annoncé comme un échec de la publication (qui serait alors programmée deux fois).
 */
export async function rememberSocialChoices(
  ctx: AccessContext,
  establishmentId: string,
  networks: string[],
  hashtags: string[] | null,
  dbx: DB = defaultDb,
): Promise<void> {
  const key = (xs: readonly string[]) => [...new Set(xs)].sort().join();
  const save = changeSocialSettings(
    ctx,
    establishmentId,
    (cur) => {
      const tags = hashtags ? hashtags.join(" ") || null : cur.hashtags;
      if (!networks.length || (key(networks) === key(cur.networks) && tags === (cur.hashtags ?? null))) return null;
      return { networks, hashtags: tags };
    },
    dbx,
  );
  await save.catch(logged("réseaux sociaux, choix gardés", undefined));
}

/* ──────────────── Connexion Meta ──────────────── */

type MetaConfig = {
  pageId: string;
  pageName: string | null;
  igUserId: string | null;
  igUsername: string | null;
  tokenHint: string;
  via?: "facebook" | "jeton";
};
/** Connexion en attente du choix de la page (la personne administre plusieurs pages) : pages proposées, sans jeton. */
type MetaChoices = { choices: { id: string; name: string; igUsername: string | null }[] };
/**
 * Choix en attente gardé à part de la connexion en service (audit ChatGPT SEC-12) : la page déjà reliée continue de
 * publier jusqu'au choix, réservé à la personne qui a ouvert la fenêtre Facebook et valable une heure.
 */
type MetaPending = MetaChoices & { enc: string; by: string; exp: number };
const META_PENDING_MS = 60 * 60_000;
function metaPending(cfg: unknown, userId: string, now: Date): MetaPending | null {
  const p = (cfg as { pending?: MetaPending } | null)?.pending;
  if (!p || typeof p.enc !== "string" || !Array.isArray(p.choices)) return null;
  return p.by === userId && p.exp > now.getTime() ? p : null;
}

async function metaRow(organizationId: string, establishmentId: string, dbx: DB) {
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.provider, META_PROVIDER),
        eq(IC.establishmentId, establishmentId),
      ),
    );
  return c ?? null;
}

/** État affichable de la connexion Meta (jamais le jeton). « awaiting » : aucun accès Meta enregistré. */
export async function getMetaStatus(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await metaRow(ctx.organizationId, establishmentId, dbx);
  const cfg = (c?.publicConfig ?? null) as (Partial<MetaConfig> & Partial<MetaChoices>) | null;
  const pending = metaPending(cfg, ctx.userId, now);
  const choices = pending
    ? pending.choices
    : c?.status === "pending_verification" && Array.isArray(cfg?.choices)
      ? cfg.choices
      : [];
  const state = choices.length
    ? ("choose" as const)
    : !c?.secretEnc
      ? ("awaiting" as const)
      : c.status === "connected"
        ? ("connected" as const)
        : c.status === "error"
          ? ("error" as const)
          : ("pending" as const);
  const app = metaAppConfig();
  return {
    state,
    choices,
    pageId: cfg?.pageId ?? null,
    pageName: cfg?.pageName ?? null,
    igUsername: cfg?.igUsername ?? null,
    hasInstagram: !!cfg?.igUserId,
    tokenHint: cfg?.tokenHint ?? null,
    lastError: c?.lastError ?? null,
    lastSyncAt: c?.lastSyncAt ?? null,
    appReady: app.ok,
    appReason: app.ok ? null : app.reason,
  };
}

/* ──────────────── Connexion Meta en un clic (v0.449) ──────────────── */

export type MetaAppConfig =
  { ok: true; appId: string; appSecret: string; redirectUri: string } | { ok: false; reason: string };
/** Application Meta d'ALTAIR déclarée sur le serveur (META_APP_ID / META_APP_SECRET, secrets GitHub). */
export function metaAppConfig(env: NodeJS.ProcessEnv = process.env): MetaAppConfig {
  const appId = env.META_APP_ID?.trim(),
    appSecret = env.META_APP_SECRET?.trim();
  const base = env.APP_URL
    ? env.APP_URL.replace(/\/$/, "")
    : env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)
      ? `https://${env.ALTAIR_DOMAIN}`
      : null;
  if (!appId || !appSecret || !/^\d{5,30}$/.test(appId))
    return {
      ok: false,
      reason: "L'application Meta d'ALTAIR n'est pas encore créée : la connexion en un clic arrive dès qu'elle l'est.",
    };
  if (!base) return { ok: false, reason: "Adresse publique du site non configurée (APP_URL)." };
  if (!encryptionAvailable()) return { ok: false, reason: "Chiffrement des accès non configuré sur le serveur." };
  return { ok: true, appId, appSecret, redirectUri: `${base}/connect/oauth/meta/retour` };
}
export function requireMetaApp(): Extract<MetaAppConfig, { ok: true }> {
  const c = metaAppConfig();
  if (!c.ok) throw new SocialError(c.reason);
  return c;
}
export const META_FLOW_TTL_MS = 10 * 60_000;
export interface MetaFlow {
  s: string;
  o: string;
  u: string;
  e: string;
  b: string;
  exp: number;
  /** « ads » : connexion « Publicité Meta (lecture) » (v0.639), même adresse de retour. */
  p?: "ads";
}
/** Page où revenir après la connexion : Réglages › Connexions (v0.569), ou Instagram, Facebook, Réseaux sociaux. */
export const metaBack = (back: string | null | undefined) =>
  back && /^\/(instagram|facebook|reseaux-sociaux|administration\/connexions)(\/[a-z-]*)?$/.test(back)
    ? back
    : "/administration/connexions";

/** Début de connexion : adresse de la fenêtre Facebook et cookie chiffré qui protège le retour. */
export async function beginMetaConnect(
  ctx: AccessContext,
  establishmentId: string,
  back: string | null,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ url: string; cookie: string }> {
  assertPermission(ctx, "connect.manage");
  const app = requireMetaApp();
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const flow: MetaFlow = {
    s: randomBytes(24).toString("base64url"),
    o: ctx.organizationId,
    u: ctx.userId,
    e: e.id,
    b: metaBack(back),
    exp: now.getTime() + META_FLOW_TTL_MS,
  };
  return { url: metaLoginUrl(app.appId, app.redirectUri, flow.s), cookie: seal(JSON.stringify(flow)) };
}

export function readMetaFlow(raw: string | null | undefined): MetaFlow | null {
  if (!raw) return null;
  try {
    const f = JSON.parse(open(raw)) as MetaFlow;
    return f && typeof f.s === "string" && typeof f.e === "string" ? f : null;
  } catch {
    return null;
  }
}

/** Enregistre une page choisie (jeton de page chiffré) : la connexion est « connectée » d'emblée, la page vient d'être lue chez Meta. */
async function storeMetaPage(ctx: AccessContext, establishmentId: string, page: MetaPage, dbx: DB, now: Date) {
  const publicConfig: MetaConfig = {
    pageId: page.id,
    pageName: page.name,
    igUserId: page.igUserId,
    igUsername: page.igUsername,
    tokenHint: page.token.slice(-4),
    via: "facebook",
  };
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: IC.id })
      .from(IC)
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.provider, META_PROVIDER),
          eq(IC.establishmentId, establishmentId),
        ),
      )
      .for("update");
    const values = {
      status: "connected" as const,
      secretEnc: seal(page.token),
      publicConfig,
      lastError: null,
      lastSyncAt: now,
    };
    if (row) await tx.update(IC).set(values).where(eq(IC.id, row.id));
    else
      await tx
        .insert(IC)
        .values({ organizationId: ctx.organizationId, establishmentId, provider: META_PROVIDER, ...values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.meta_connect",
      entityType: "integration",
      entityId: establishmentId,
      after: {
        pageId: page.id,
        pageName: page.name,
        instagram: page.igUsername,
        tokenHint: publicConfig.tokenHint,
        via: "facebook",
        ok: true,
      },
    });
  });
}

/**
 * Retour de la fenêtre Facebook : échange du code, jeton longue durée, pages administrées. Une seule page (ou une seule avec
 * Instagram) : reliée tout de suite. Plusieurs : la personne choisit (jetons gardés chiffrés en attendant, jamais affichés).
 */
export async function finishMetaConnect(
  ctx: AccessContext,
  params: { code?: string | null; state?: string | null; error?: string | null },
  flowCookie: string | null | undefined,
  dbx: DB = defaultDb,
  now = new Date(),
  fetcher?: MetaFetcher,
): Promise<{ back: string; linked: string | null }> {
  assertPermission(ctx, "connect.manage");
  const app = requireMetaApp();
  const flow = readMetaFlow(flowCookie);
  const back = flow?.b ?? "/administration/connexions";
  if (params.error)
    throw new SocialError(
      params.error === "access_denied"
        ? "Connexion annulée sur Facebook : rien n'a été enregistré."
        : "Facebook a refusé la connexion : réessayez.",
    );
  if (
    !flow ||
    flow.p === "ads" ||
    flow.exp < now.getTime() ||
    !params.state ||
    flow.s !== params.state ||
    flow.o !== ctx.organizationId ||
    flow.u !== ctx.userId ||
    !params.code
  )
    throw new SocialError("Demande de connexion expirée ou invalide : relancez « Relier Facebook et Instagram ».");
  const e = await requireEstablishment(ctx, flow.e, dbx);
  let pages: MetaPage[];
  try {
    const userToken = await exchangeMetaCode(app, params.code, fetcher);
    pages = await listMetaPages(userToken, fetcher);
  } catch (err) {
    if (err instanceof MetaError) throw new SocialError(err.message);
    throw err;
  }
  if (!pages.length)
    throw new SocialError(
      "Aucune page Facebook trouvée : vous devez être administrateur de la page du restaurant, et la cocher dans la fenêtre Facebook.",
    );
  const withIg = pages.filter((p) => p.igUserId);
  const only = pages.length === 1 ? pages[0]! : withIg.length === 1 ? withIg[0]! : null;
  if (only) {
    await storeMetaPage(ctx, e.id, only, dbx, now);
    return { back, linked: only.igUsername ? `${only.name} et @${only.igUsername}` : only.name };
  }
  // Plusieurs pages : choix à faire dans ALTAIR, gardé à part ; la connexion en service n'est pas touchée.
  const pending: MetaPending = {
    choices: pages.slice(0, 25).map((p) => ({ id: p.id, name: p.name, igUsername: p.igUsername })),
    enc: seal(JSON.stringify(pages.slice(0, 25))),
    by: ctx.userId,
    exp: now.getTime() + META_PENDING_MS,
  };
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: IC.id, publicConfig: IC.publicConfig })
      .from(IC)
      .where(
        and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, META_PROVIDER), eq(IC.establishmentId, e.id)),
      )
      .for("update");
    if (row) {
      const cfg = { ...((row.publicConfig as Record<string, unknown> | null) ?? {}) };
      delete cfg.choices;
      await tx
        .update(IC)
        .set({ publicConfig: { ...cfg, pending } })
        .where(eq(IC.id, row.id));
    } else
      await tx.insert(IC).values({
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        provider: META_PROVIDER,
        status: "pending_verification" as const,
        publicConfig: { pending },
        lastError: null,
      });
  });
  return { back, linked: null };
}

/** Choix de la page parmi celles rendues par Facebook. */
export async function chooseMetaPage(
  ctx: AccessContext,
  establishmentId: string,
  pageId: string,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  assertPermission(ctx, "connect.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const c = await metaRow(ctx.organizationId, e.id, dbx);
  const pending = metaPending(c?.publicConfig, ctx.userId, now);
  const legacy = !pending && c?.secretEnc && c.status === "pending_verification" ? c.secretEnc : null;
  if (!pending && !legacy)
    throw new SocialError(
      "Aucun choix de page en attente (ou choix expiré) : relancez « Relier Facebook et Instagram ».",
    );
  let pages: MetaPage[];
  try {
    pages = JSON.parse(open(pending ? pending.enc : legacy!)) as MetaPage[];
  } catch {
    throw new SocialError("Choix expiré : relancez « Relier Facebook et Instagram ».");
  }
  const page = Array.isArray(pages) ? pages.find((p) => p.id === pageId) : undefined;
  if (!page) throw new SocialError("Page introuvable dans la liste rendue par Facebook.", { code: "introuvable" });
  await storeMetaPage(ctx, e.id, page, dbx, now);
  return page.igUsername ? `${page.name} et @${page.igUsername}` : page.name;
}

/** Enregistre le jeton de page Meta (chiffré) et le vérifie aussitôt ; la connexion n'est « connectée » qu'après vérification. */
export async function saveMetaConnection(
  ctx: AccessContext,
  establishmentId: string,
  rawToken: string,
  rawPageId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "connect.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const token = rawToken.trim(),
    pageId = rawPageId.trim();
  if (!/^[A-Za-z0-9_.|-]{30,600}$/.test(token))
    throw new SocialError("Jeton Meta invalide : copiez-le en entier, sans espace.");
  if (!/^\d{3,30}$/.test(pageId)) throw new SocialError("Identifiant de page Facebook invalide (chiffres seulement).");
  if (!encryptionAvailable())
    throw new SocialError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const existing = await metaRow(ctx.organizationId, establishmentId, dbx);
  const base: MetaConfig = { pageId, pageName: null, igUserId: null, igUsername: null, tokenHint: token.slice(-4) };
  const values = {
    status: "pending_verification" as const,
    secretEnc: seal(token),
    lastError: null,
    publicConfig: base,
  };
  if (existing) await dbx.update(IC).set(values).where(eq(IC.id, existing.id));
  else
    await dbx
      .insert(IC)
      .values({ organizationId: ctx.organizationId, establishmentId, provider: META_PROVIDER, ...values });
  // Connexion retirée ou changée pendant la vérification (C12-036) : le dernier geste l'emporte.
  const encore = and(
    eq(IC.organizationId, ctx.organizationId),
    eq(IC.provider, META_PROVIDER),
    eq(IC.establishmentId, establishmentId),
    eq(IC.secretEnc, values.secretEnc),
  );
  let result: { ok: boolean; error: string | null };
  try {
    const v = await verifyPage(token, pageId, fetcher);
    await dbx
      .update(IC)
      .set({
        status: "connected",
        lastError: null,
        lastSyncAt: new Date(),
        publicConfig: { ...base, pageName: v.pageName, igUserId: v.igUserId, igUsername: v.igUsername },
      })
      .where(encore);
    result = { ok: true, error: null };
  } catch (e) {
    const error = e instanceof MetaError ? e.message : "Erreur technique pendant la vérification.";
    if (!(e instanceof MetaError)) console.error("[réseaux sociaux] vérification Meta", e);
    await dbx.update(IC).set({ status: "error", lastError: error }).where(encore);
    result = { ok: false, error };
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.meta_connect",
    entityType: "integration",
    entityId: establishmentId,
    after: { pageId, tokenHint: base.tokenHint, ...result },
  });
  return result;
}

/** Retire la connexion Meta : le jeton est effacé, les publications planifiées restent en attente d'accès. */
export async function disconnectMeta(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .delete(IC)
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.provider, META_PROVIDER),
          eq(IC.establishmentId, establishmentId),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.meta_disconnect",
      entityType: "integration",
      entityId: establishmentId,
    });
  });
}

/** Délai entre deux recherches du compte Instagram quand la page n'en avait pas encore. */
const IG_RECHECK_MS = 5 * 60_000;

async function activeConnection(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  fetcher?: MetaFetcher,
): Promise<MetaConnection | null> {
  const c = await metaRow(organizationId, establishmentId, dbx);
  if (!c?.secretEnc || c.status !== "connected" || !encryptionAvailable()) return null;
  const cfg = c.publicConfig as MetaConfig;
  let token: string;
  try {
    token = open(c.secretEnc);
  } catch {
    // Clé de chiffrement changée ou accès abîmé (tour 6 Marketing) : les pages s'affichent avec « connexion en
    // erreur, reliez de nouveau » au lieu d'une erreur 500.
    await dbx
      .update(IC)
      .set({
        status: "error",
        lastError: "Accès Meta illisible sur le serveur : reliez de nouveau Facebook et Instagram.",
      })
      .where(connexionInchangee(c));
    return null;
  }
  const conn: MetaConnection = { token, pageId: cfg.pageId, igUserId: cfg.igUserId };
  // Instagram rattaché à la page APRÈS la liaison : on le retrouve seul, sans « Relier de nouveau ».
  if (!conn.igUserId && (!c.lastSyncAt || Date.now() - c.lastSyncAt.getTime() > IG_RECHECK_MS)) {
    let found: Awaited<ReturnType<typeof verifyPage>> | null = null;
    try {
      found = await verifyPage(conn.token, conn.pageId, fetcher);
    } catch {
      found = null; // Meta indisponible : on réessaiera au prochain passage.
    }
    // Page changée ou retirée pendant la recherche (C12-053) : l'Instagram de l'ancienne page ne la remplace pas.
    const [encore] = await dbx
      .update(IC)
      .set({
        lastSyncAt: new Date(),
        ...(found?.igUserId
          ? {
              publicConfig: {
                ...cfg,
                pageName: found.pageName,
                igUserId: found.igUserId,
                igUsername: found.igUsername,
              },
            }
          : {}),
      })
      .where(connexionInchangee(c))
      .returning({ id: IC.id });
    if (!encore) return null;
    if (found?.igUserId) {
      conn.igUserId = found.igUserId;
      await writeAudit(dbx, {
        organizationId,
        userId: null,
        action: "social.meta_instagram_found",
        entityType: "integration",
        entityId: establishmentId,
        after: { igUsername: found.igUsername },
      });
    }
  }
  return conn;
}

/** Connexion vérifiée de l'établissement, sinon une erreur lisible (pages Profil et Ma page). */
async function requireConnection(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<MetaConnection> {
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx);
  if (!conn) throw new SocialError("Reliez d'abord Facebook et Instagram (onglet Connexion).");
  return conn;
}
/**
 * Connexion Meta active de l'établissement pour les commentaires et la comparaison (v0.699,
 * `social-engagement.ts`) : jeton de la page et nom du compte Instagram relié. null = rien de relié.
 */
export async function engagementConnection(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  fetcher?: MetaFetcher,
): Promise<{ conn: MetaConnection; igUsername: string | null } | null> {
  const conn = await activeConnection(organizationId, establishmentId, dbx, fetcher);
  if (!conn) return null;
  const row = await metaRow(organizationId, establishmentId, dbx);
  return { conn, igUsername: (row?.publicConfig as MetaConfig | undefined)?.igUsername ?? null };
}
const metaMessage = (e: unknown) => {
  if (e instanceof MetaError) return new SocialError(e.message);
  return e;
};

/** Profil Instagram (lecture seule). null quand rien n'est relié. */
export async function getInstagramProfile(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx, fetcher);
  if (!conn) return null;
  if (!conn.igUserId)
    throw new SocialError(
      "Aucun compte Instagram professionnel n'est rattaché à votre page Facebook. Rattachez-le dans Facebook (page › Paramètres › Comptes liés › Instagram) : ALTAIR le retrouvera seul en quelques minutes.",
    );
  try {
    return await instagramProfile(conn, fetcher);
  } catch (err) {
    throw metaMessage(err);
  }
}

/** Infos de la page Facebook. null quand rien n'est relié. */
export async function getFacebookPage(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx);
  if (!conn) return null;
  try {
    return await readPageInfo(conn, fetcher);
  } catch (err) {
    throw metaMessage(err);
  }
}

/**
 * Avis Facebook (v0.698, Marketing lot 3) : recommandations de la page reliée lues en direct, sans enregistrement ni
 * réponse automatique. null = page non reliée. Une permission manquante (connexion faite avant la v0.698) donne un
 * message « reliez de nouveau la page ».
 */
export async function getFacebookRecommendations(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx);
  if (!conn) return null;
  try {
    const items = await readPageRatings(conn, fetcher);
    return { items, error: null as string | null, pageId: conn.pageId };
  } catch (err) {
    if (!(err instanceof MetaError)) throw err;
    const missing = /Permission Meta manquante/.test(err.message);
    return {
      items: [] as PageRecommendation[],
      error: missing
        ? "Facebook n'a pas encore autorisé la lecture des avis : reliez de nouveau la page dans Réglages › Connexions et acceptez « avis de la page »."
        : err.message,
      pageId: conn.pageId,
    };
  }
}

const pageSchema = z.object({
  about: z.string().trim().max(255, "À propos : 255 caractères au plus"),
  phone: z
    .string()
    .trim()
    .max(40, "Téléphone trop long")
    .refine((v) => !v || /^[+\d][\d .()-]{5,}$/.test(v), "Numéro de téléphone mal écrit (ex. 06 12 34 56 78)."),
  website: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) => !v || (v.length <= 300 && /^https?:\/\/[^\s]+\.[^\s]+$/.test(v)),
      "Site : adresse complète (https://…)",
    ),
  email: z
    .string()
    .trim()
    .max(120)
    .refine((v) => !v || estAdresseMail(v, 120), "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr)."),
  hours: z.record(z.string(), z.string()).optional(),
});
export type PageInput = z.input<typeof pageSchema>;

/** Horaires « mar. 12:00-14:30 19:00-22:30 » saisis jour par jour → clés de la page Facebook. Jour vide = fermé. */
export function pageHoursFrom(days: Record<string, string>): PageHours {
  const out: PageHours = {};
  for (const [day, raw] of Object.entries(days)) {
    if (!/^(mon|tue|wed|thu|fri|sat|sun)$/.test(day)) continue;
    const ranges = raw.trim()
      ? raw
          .trim()
          .split(/[\s,;]+/)
          .filter(Boolean)
      : [];
    if (ranges.length > 2) throw new SocialError("Deux plages horaires par jour au plus.");
    ranges.forEach((r, i) => {
      const m = /^(\d{1,2})[:h](\d{2})-(\d{1,2})[:h](\d{2})$/.exec(r);
      if (!m) throw new SocialError(`Horaire « ${r} » : écrivez par exemple 12:00-14:30.`);
      const open = `${m[1]!.padStart(2, "0")}:${m[2]}`,
        close = `${m[3]!.padStart(2, "0")}:${m[4]}`;
      if (!isHHMM(open) || !isHHMM(close)) throw new SocialError(`Horaire « ${r} » invalide.`);
      out[`${day}_${i + 1}_open`] = open;
      out[`${day}_${i + 1}_close`] = close;
    });
  }
  return out;
}

/** Modifie les infos de la page Facebook (droit marketing.manage), avec trace. */
export async function saveFacebookPage(
  ctx: AccessContext,
  establishmentId: string,
  input: PageInput,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.manage");
  const conn = await requireConnection(ctx, establishmentId, dbx);
  const v = pageSchema.parse(input);
  try {
    await updatePageInfo(
      conn,
      { about: v.about, phone: v.phone, website: v.website, email: v.email, ...(v.hours ? { hours: v.hours } : {}) },
      fetcher,
    );
  } catch (err) {
    throw metaMessage(err);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.page_update",
    entityType: "integration",
    entityId: establishmentId,
    after: { about: v.about, phone: v.phone, website: v.website, email: v.email, hours: v.hours ?? null },
  });
}

/** Jours Google → préfixes des clés d'horaires de la page Facebook. */
const FB_DAY: Record<Day, string> = {
  MONDAY: "mon",
  TUESDAY: "tue",
  WEDNESDAY: "wed",
  THURSDAY: "thu",
  FRIDAY: "fri",
  SATURDAY: "sat",
  SUNDAY: "sun",
};

/** Horaires de la fiche Google → horaires de la page Facebook (deux plages par jour au plus, comme Facebook). */
export function pageHoursFromWeek(week: WeekHours): PageHours {
  const out: PageHours = {};
  for (const d of DAYS) {
    const slots = week[d] ?? [];
    if (slots.length > 2) throw new SocialError(`${DAY_LABELS[d]} : Facebook n'accepte que deux plages par jour.`);
    slots.forEach((sl, i) => {
      if (!isHHMM(sl.open) || !isHHMM(sl.close)) throw new SocialError(`${DAY_LABELS[d]} : horaire invalide.`);
      out[`${FB_DAY[d]}_${i + 1}_open`] = sl.open;
      out[`${FB_DAY[d]}_${i + 1}_close`] = sl.close;
    });
  }
  return out;
}

/**
 * Horaires saisis une seule fois (v0.635, audit MKX-12) : les horaires envoyés à la fiche Google partent aussi sur la page
 * Facebook reliée. Seuls les horaires sont envoyés (le reste de la page n'est pas touché). `sent: false` avec la raison
 * quand Facebook n'est pas relié ; une erreur Facebook remonte en SocialError (Google reste à jour).
 */
export async function syncFacebookHours(
  ctx: AccessContext,
  establishmentId: string,
  week: WeekHours,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<{ sent: boolean; reason?: string }> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx, fetcher);
  if (!conn) return { sent: false, reason: "page Facebook non reliée" };
  const hours = pageHoursFromWeek(week);
  try {
    await updatePageInfo(conn, { hours }, fetcher);
  } catch (err) {
    throw metaMessage(err);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.page_hours_sync",
    entityType: "integration",
    entityId: establishmentId,
    after: { hours, source: "fiche Google" },
  });
  return { sent: true };
}

/* ──────────────── Publications ──────────────── */

const postCols = {
  id: P.id,
  establishmentId: P.establishmentId,
  visualId: P.visualId,
  source: P.source,
  kind: P.kind,
  mediaIds: P.mediaIds,
  videoId: P.videoId,
  sourceKey: P.sourceKey,
  networks: P.networks,
  caption: P.caption,
  scheduledAt: P.scheduledAt,
  status: P.status,
  imageFormat: P.imageFormat,
  hasImage: sql<boolean>`${P.image} IS NOT NULL`,
  approvedAt: P.approvedAt,
  publishedAt: P.publishedAt,
  attempts: P.attempts,
  lastError: P.lastError,
  external: P.external,
  stats: P.stats,
  statsAt: P.statsAt,
  createdAt: P.createdAt,
  updatedAt: P.updatedAt,
};

async function getPostRow(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select(postCols)
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function getPost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const r = await getPostRow(ctx, id, dbx);
  const visual = r.visualId
    ? ((
        await dbx
          .select({ id: V.id, title: V.title, template: V.template, format: V.format })
          .from(V)
          .where(and(eq(V.id, r.visualId), eq(V.organizationId, ctx.organizationId)))
      )[0] ?? null)
    : null;
  const V2 = schema.socialVideos;
  const [video] =
    r.kind === "reel" && r.videoId
      ? await dbx
          .select({
            fileName: V2.fileName,
            seconds: V2.seconds,
            size: V2.size,
            status: V2.status,
            token: V2.publicToken,
          })
          .from(V2)
          .where(and(eq(V2.id, r.videoId), eq(V2.organizationId, ctx.organizationId)))
      : [];
  return { ...r, visual, video: video ?? null };
}

/** « 2026-12-01T11:30 » (heure de Paris, champ datetime-local) → instant. */
export function parseLocalDateTime(v: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(v.trim());
  if (!m || !isHHMM(m[2])) throw new SocialError("Date et heure de publication invalides.");
  return parisInstant(m[1]!, m[2]!);
}

const networksOf = (a: unknown): SocialNetwork[] => {
  const n = [...new Set(Array.isArray(a) ? a : [])].filter(isNetwork);
  if (!n.length) throw new SocialError("Choisissez au moins un réseau.");
  return n;
};
function checkCaption(caption: string, networks: SocialNetwork[], kind: PostKind = "post") {
  const p = captionProblems(caption, networks, kind);
  if (p.length) throw new SocialError(p.join(" "));
  return caption.trim();
}

export type ScheduleInput = {
  visualId: string;
  networks: string[];
  caption: string;
  scheduledAt: string;
  kind?: string;
};

/**
 * Double clic, deux onglets (tour 6 Marketing) ou nouvel essai après une réponse perdue par le réseau (appli MARKETING,
 * tour 28) : la même publication, enregistrée depuis moins de 10 minutes, partirait deux fois sur Instagram ou Facebook.
 * Verrou par établissement puis refus, même si la première est déjà en ligne. Sans texte (story), ce sont la photo, la vidéo
 * ou le visuel qui sont comparés.
 */
async function refuseTwinPost(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  post: {
    kind: PostKind;
    caption: string;
    networks: string[];
    mediaIds?: string[];
    videoId?: string;
    visualId?: string;
  },
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`social_post:${establishmentId}`}))`);
  const recent = await tx
    .select({
      networks: P.networks,
      status: P.status,
      kind: P.kind,
      mediaIds: P.mediaIds,
      videoId: P.videoId,
      visualId: P.visualId,
    })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, establishmentId),
        eq(P.caption, post.caption),
        inArray(P.status, ["planifie", "a_valider", "publie", "partiel"]),
        gte(P.createdAt, sql`now() - interval '10 minutes'`),
      ),
    );
  const twin = recent.find(
    (r) =>
      [...r.networks].sort().join() === [...post.networks].sort().join() &&
      (post.caption.trim() !== "" ||
        (r.kind === post.kind &&
          (r.mediaIds ?? []).join() === (post.mediaIds ?? []).join() &&
          r.videoId === (post.videoId ?? null) &&
          r.visualId === (post.visualId ?? null))),
  );
  if (twin)
    throw new SocialError(
      `Cette publication est déjà ${twin.status === "publie" || twin.status === "partiel" ? "partie" : "prévue"} (enregistrée à l'instant) : rien n'est ajouté.`,
    );
}

/** Programme la publication d'un visuel du Studio (planifiée directement : la personne qui programme valide). */
export async function schedulePost(
  ctx: AccessContext,
  input: ScheduleInput,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(input.visualId)) throw new SocialError("Visuel introuvable.", { code: "introuvable" });
  const [v] = await dbx
    .select({
      id: V.id,
      establishmentId: V.establishmentId,
      template: V.template,
      format: V.format,
      content: V.content,
      hasPhoto: sql<boolean>`${V.photo} IS NOT NULL`,
    })
    .from(V)
    .where(and(eq(V.id, input.visualId), eq(V.organizationId, ctx.organizationId)));
  if (!v) throw new SocialError("Visuel introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const kind: PostKind = input.kind === "story" ? "story" : "post";
  if (kind === "story" ? !isRenderFormat(v.format) : !isPostableFormat(v.format))
    throw new SocialError(
      `Le format « ${formatOf(v.format).label} » ne se publie pas dans le fil : choisissez le format carré, portrait ou Facebook dans le Studio.`,
    );
  if (!isTemplate(v.template)) throw new SocialError("Modèle invalide.");
  const missing = missingFields(parseContent(v.template, v.content), v.hasPhoto);
  if (missing.length) throw new SocialError(`Visuel incomplet : ${missing.join(", ")}.`);
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, kind);
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() < now.getTime() - 60_000) throw new SocialError("La date de publication est passée.");
  const id = await dbx.transaction(async (tx) => {
    await refuseTwinPost(tx, ctx, v.establishmentId, { kind, caption, networks, visualId: v.id });
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        visualId: v.id,
        source: "manuel",
        kind,
        networks,
        caption,
        scheduledAt: at,
        status: "planifie",
        imageFormat: v.format,
        publicToken: newToken(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_schedule",
      entityType: "social_post",
      entityId: r!.id,
      after: { visualId: v.id, networks, scheduledAt: at.toISOString() },
    });
    return r!.id;
  });
  // Image dessinée tout de suite par le serveur quand c'est possible (sinon par le navigateur à l'ouverture du calendrier).
  await renderPendingImages(dbx, { postId: id }).catch((e) => console.error("[réseaux sociaux] dessin", e));
  return id;
}

export type PhotoPostInput = {
  establishmentId: string;
  mediaIds: string[];
  kind: string;
  networks: string[];
  caption: string;
  scheduledAt: string;
};

/** Programme une publication à partir de photos de la photothèque : photo, carrousel (2 à 10) ou story. */
export async function schedulePhotoPost(
  ctx: AccessContext,
  input: PhotoPostInput,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!isPostKind(input.kind) || input.kind === "reel") throw new SocialError("Type de publication invalide.");
  const kind = input.kind;
  const ids = [...new Set(input.mediaIds)].filter(isUuid);
  const pb = ids.length ? mediaCountProblem(kind, ids.length) : "Choisissez au moins une photo.";
  if (pb) throw new SocialError(pb);
  const found = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        inArray(M.id, ids),
        isNull(M.archivedAt),
        inArray(M.mime, PHOTO_MIMES),
        ne(M.source, "produit"),
        or(isNull(M.establishmentId), eq(M.establishmentId, e.id)),
      ),
    );
  if (found.length !== ids.length)
    throw new SocialError("Photo introuvable dans la photothèque de l'établissement.", { code: "introuvable" });
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, kind);
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() < now.getTime() - 60_000) throw new SocialError("La date de publication est passée.");
  return dbx.transaction(async (tx) => {
    await refuseTwinPost(tx, ctx, e.id, { kind, caption, networks, mediaIds: ids });
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        source: "manuel",
        kind,
        mediaIds: ids,
        networks,
        caption,
        scheduledAt: at,
        status: "planifie",
        publicToken: newToken(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_schedule",
      entityType: "social_post",
      entityId: r!.id,
      after: { kind, mediaIds: ids, networks, scheduledAt: at.toISOString() },
    });
    return r!.id;
  });
}

/**
 * Publication d'une campagne de groupe (v0.638) : une photo partagée de la photothèque, « à valider » par
 * l'établissement (qui peut modifier le texte avant), jamais publiée sans cette validation.
 */
export async function draftCampaignSocialPost(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    mediaId: string;
    networks: string[];
    caption: string;
    scheduledAt: Date;
    campaignId: string;
  },
  dbx: DB | Tx = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const [m] = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.id, input.mediaId),
        isNull(M.archivedAt),
        inArray(M.mime, PHOTO_MIMES),
        ne(M.source, "produit"),
        or(isNull(M.establishmentId), eq(M.establishmentId, input.establishmentId)),
      ),
    );
  if (!m) throw new SocialError("Photo introuvable dans la photothèque de l'établissement.");
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, "post");
  const r = await dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        source: "campagne",
        sourceKey: input.campaignId,
        kind: "post",
        mediaIds: [m.id],
        networks,
        caption,
        scheduledAt: input.scheduledAt,
        status: "a_valider",
        publicToken: newToken(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_campaign_draft",
      entityType: "social_post",
      entityId: r!.id,
      after: { establishmentId: input.establishmentId, campaignId: input.campaignId, networks },
    });
    return r;
  });
  return r!.id;
}

/** Programme une vidéo (reel Instagram et/ou vidéo Facebook, v0.637) envoyée et vérifiée (`social-video.ts`). */
export async function scheduleVideoPost(
  ctx: AccessContext,
  input: { establishmentId: string; videoId: string; networks: string[]; caption: string; scheduledAt: string },
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  let video;
  try {
    video = await readyVideo(ctx, input.videoId, e.id, dbx);
  } catch (err) {
    throw new SocialError(raisonLisible(err, "Vidéo introuvable."));
  }
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, "reel");
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() < now.getTime() - 60_000) throw new SocialError("La date de publication est passée.");
  return dbx.transaction(async (tx) => {
    await refuseTwinPost(tx, ctx, e.id, { kind: "reel", caption, networks, videoId: video.id });
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        source: "manuel",
        kind: "reel",
        videoId: video.id,
        networks,
        caption,
        scheduledAt: at,
        status: "planifie",
        publicToken: newToken(),
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_schedule",
      entityType: "social_post",
      entityId: r!.id,
      after: { kind: "reel", videoId: video.id, seconds: video.seconds, networks, scheduledAt: at.toISOString() },
    });
    return r!.id;
  });
}

/** Modifie la légende, les réseaux ou la date d'une publication non publiée. */
export async function updatePost(
  ctx: AccessContext,
  id: string,
  input: { networks: string[]; caption: string; scheduledAt: string },
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string,
) {
  assertPermission(ctx, "marketing.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!EDITABLE_STATUSES.includes(before.status as SocialStatus))
    throw new SocialError("Cette publication n'est plus modifiable.");
  const networks = networksOf(input.networks);
  const caption = checkCaption(input.caption, networks, isPostKind(before.kind) ? before.kind : "post");
  const at = parseLocalDateTime(input.scheduledAt);
  if (at.getTime() !== before.scheduledAt.getTime() && at.getTime() < now.getTime() - 60_000)
    throw new SocialError("La date de publication est passée.");
  if (vue && vue !== versionPublication(before)) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    if (versionPublication({ ...before, networks, caption, scheduledAt: at }) === versionPublication(before)) return;
    throw new SocialError(CHANGE_AVANT_SAISIE);
  }
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(P)
      .set({
        networks,
        caption,
        scheduledAt: at,
        status: before.status === "echec" ? "planifie" : before.status,
        attempts: before.status === "echec" ? 0 : before.attempts,
        ...(before.status === "echec" ? { external: SANS_DOUTE } : {}),
        lastError: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(P.id, before.id),
          eq(P.status, before.status),
          eq(P.organizationId, ctx.organizationId),
          vue ? inchangee(before.updatedAt) : undefined,
        ),
      )
      .returning({ id: P.id });
    if (!done) throw new SocialError(vue ? CHANGE_AVANT_SAISIE : "Cette publication n'est plus modifiable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_update",
      entityType: "social_post",
      entityId: before.id,
      before: { networks: before.networks, scheduledAt: before.scheduledAt.toISOString(), captionChanged: false },
      after: { networks, scheduledAt: at.toISOString(), captionChanged: caption !== before.caption },
    });
  });
}

/** Rien n'a bougé depuis la lecture `lu` (à la milliseconde : la précision des dates JavaScript). */
const inchangee = (lu: Date) => sql`date_trunc('milliseconds', ${P.updatedAt}) = ${lu}`;

async function setStatus(
  ctx: AccessContext,
  id: string,
  from: SocialStatus[],
  to: SocialStatus,
  action: string,
  extra: PgUpdateSetSource<typeof P>,
  dbx: DB,
  vue?: string,
) {
  assertPermission(ctx, "marketing.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!from.includes(before.status as SocialStatus)) throw new SocialError(dejaFait("publication", before.status));
  if (vue && vue !== versionPublication(before)) throw new SocialError(CHANGE_AVANT_ENVOI);
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({ status: to, updatedAt: new Date(), ...extra })
      .where(
        and(
          eq(P.id, before.id),
          eq(P.organizationId, ctx.organizationId),
          eq(P.status, before.status),
          vue ? inchangee(before.updatedAt) : undefined,
        ),
      )
      .returning({ id: P.id });
    if (!done.length) throw new SocialError("La publication vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "social_post",
      entityId: before.id,
      before: { status: before.status },
      after: { status: to },
    });
  });
}

/** Valide une publication générée automatiquement (mode « à valider »). */
export const approvePost = (ctx: AccessContext, id: string, dbx: DB = defaultDb, vue?: string) =>
  setStatus(
    ctx,
    id,
    ["a_valider"],
    "planifie",
    "social.post_approve",
    { approvedBy: ctx.userId, approvedAt: new Date() },
    dbx,
    vue,
  );
/**
 * Annule une publication pas encore parue. Déjà en ligne sur un réseau (nouvel essai en attente sur l'autre) : seul ce qui
 * reste est abandonné, la publication garde « Publiée en partie » car elle est bien visible.
 */
export async function cancelPost(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const p = await getPostRow(ctx, id, dbx);
  const online = p.networks.some((n) => p.external[n]);
  await setStatus(
    ctx,
    id,
    ["a_valider", "planifie", "echec"],
    online ? "partiel" : "annule",
    "social.post_cancel",
    {},
    dbx,
  );
}
/** Nouvel essai après un échec, même partiel : un réseau déjà publié n'est jamais republié (compteur remis à zéro). */
export const retryPost = (ctx: AccessContext, id: string, dbx: DB = defaultDb) =>
  setStatus(
    ctx,
    id,
    ["echec", "partiel"],
    "planifie",
    "social.post_retry",
    { attempts: 0, lastError: null, external: SANS_DOUTE },
    dbx,
  );

/** Image PNG dessinée par le navigateur à partir du visuel : taille exacte du format vérifiée sur les octets. */
export async function attachPostImage(ctx: AccessContext, id: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const before = await getPostRow(ctx, id, dbx);
  if (!EDITABLE_STATUSES.includes(before.status as SocialStatus))
    throw new SocialError("Cette publication n'est plus modifiable.");
  if (!before.imageFormat || !isRenderFormat(before.imageFormat)) throw new SocialError("Format d'image invalide.");
  if (!bytes.length || bytes.length > MAX_POST_IMAGE_BYTES)
    throw new SocialError("Image vide ou trop lourde (8 Mo au plus).");
  const size = pngSize(bytes),
    f = formatOf(before.imageFormat);
  if (!size) throw new SocialError("L'image doit être un PNG.");
  if (size.w !== f.w || size.h !== f.h)
    throw new SocialError(`Image de ${size.w}×${size.h} : ${f.w}×${f.h} attendu pour ce format.`);
  await dbx.transaction(async (tx) => {
    await tx
      .update(P)
      .set({ image: Buffer.from(bytes), imageMime: "image/png", updatedAt: new Date() })
      .where(and(eq(P.id, before.id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.post_image",
      entityType: "social_post",
      entityId: before.id,
      after: { bytes: bytes.length, format: before.imageFormat },
    });
  });
}

export async function readPostImage(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const r = await getPostRow(ctx, id, dbx);
  const [p] = await dbx
    .select({ data: P.image, mime: P.imageMime })
    .from(P)
    .where(and(eq(P.id, r.id), eq(P.organizationId, ctx.organizationId)));
  if (!p?.data || !p.mime) throw new SocialError("Image introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}

/** Image en JPEG (Instagram n'accepte que le JPEG), réduite à 1 440 px de large au plus. null si illisible. */
export async function toJpeg(data: Buffer, mime: string): Promise<Buffer | null> {
  if (!imageLooksWhole(data)) return null;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const img = await loadImageSafe(data);
    if (mime === "image/jpeg" && img.width <= 1440 && data.length <= MAX_POST_IMAGE_BYTES) return data;
    const k = Math.min(1, 1440 / img.width);
    const c = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return Buffer.from(await c.encode("jpeg", 90));
  } catch {
    return null;
  }
}

/**
 * Image lue par Meta au moment de la publication (adresse publique non devinable), toujours en JPEG. Servie seulement pour
 * une publication planifiée ou publiée ; jamais pour un brouillon à valider ou une publication annulée. `n` : rang de la
 * photo (carrousel), à partir de 1.
 */
export async function readPublicPostImage(token: string, n = 1, dbx: DB = defaultDb) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token) || !Number.isInteger(n) || n < 1 || n > 10) return null;
  const [p] = await dbx
    .select({ organizationId: P.organizationId, data: P.image, mime: P.imageMime, mediaIds: P.mediaIds })
    .from(P)
    .where(and(eq(P.publicToken, token), inArray(P.status, ["planifie", "publie", "partiel"])));
  if (!p) return null;
  let raw: { data: Buffer; mime: string } | null = null;
  if (p.mediaIds.length) {
    const id = p.mediaIds[n - 1];
    if (!id) return null;
    const [m] = await dbx
      .select({ data: M.data, mime: M.mime })
      .from(M)
      .where(and(eq(M.id, id), eq(M.organizationId, p.organizationId)));
    raw = m ?? null;
  } else if (n === 1 && p.data && p.mime) raw = { data: p.data, mime: p.mime };
  if (!raw) return null;
  const jpeg = await toJpeg(raw.data, raw.mime);
  return jpeg ? { data: jpeg, mime: "image/jpeg" } : null;
}

/** Calendrier : publications des établissements choisis entre deux jours (heure de Paris, bornes incluses). */
export async function listPosts(
  ctx: AccessContext,
  establishmentIds: string[],
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx
    .select({ ...postCols, establishmentName: schema.establishments.name, visualTitle: V.title })
    .from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .leftJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.scheduledAt, parisInstant(from, "00:00")),
        lt(P.scheduledAt, parisInstant(addDaysIso(to, 1), "00:00")),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(500);
  const out = rows.map((r) => ({ ...r, day: parisDay(r.scheduledAt), time: parisTime(r.scheduledAt) }));
  // Anti-répétition (v0.164) : trop de publications le même jour, même sujet trop rapproché.
  const warnings = await postWarningsUnchecked(
    ctx.organizationId,
    out.filter((r) => r.status !== "annule" && r.status !== "publie"),
    dbx,
  );
  return out.map((r) => ({ ...r, warnings: warnings.get(r.id) ?? [] }));
}

/** Nombre de publications à valider (pastille du menu). */
export async function pendingApprovalCount(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return 0;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        eq(P.status, "a_valider"),
      ),
    );
  return r?.n ?? 0;
}

/**
 * Publications dont l'image n'est pas encore dessinée, avec ce qu'il faut au navigateur pour la dessiner
 * (contenu du visuel, charte, adresses de la photo et du logo). Seulement pour qui peut modifier.
 */
export async function postsNeedingImage(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx
    .select({
      id: P.id,
      establishmentId: P.establishmentId,
      format: P.imageFormat,
      visualId: V.id,
      template: V.template,
      content: V.content,
      hasPhoto: sql<boolean>`${V.photo} IS NOT NULL`,
      visualUpdatedAt: V.updatedAt,
    })
    .from(P)
    .innerJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        isNull(P.image),
        inArray(P.status, [...EDITABLE_STATUSES]),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(20);
  const brands = new Map<string, Brand>();
  for (const id of new Set(rows.map((r) => r.establishmentId)))
    brands.set(id, await loadBrand(ctx.organizationId, id, dbx));
  return rows
    .filter((r) => r.format && isRenderFormat(r.format) && isTemplate(r.template))
    .map((r) => ({
      id: r.id,
      format: r.format as "carre" | "portrait" | "facebook" | "story",
      template: r.template as StudioTemplate,
      content: r.content,
      brand: brands.get(r.establishmentId)!,
      photoUrl: r.hasPhoto ? `/studio/photo/${r.visualId}?v=${r.visualUpdatedAt.getTime()}` : null,
      logoUrl: brands.get(r.establishmentId)!.hasLogo ? `/studio/logo/${r.establishmentId}` : null,
    }));
}

/**
 * Images que le serveur n'a pas su dessiner : laissées de côté une heure, elles prenaient les places des autres (C12-092).
 * Seul un dessin raté compte, pas une coupure de la base, et un visuel corrigé depuis est redessiné tout de suite (C12-098).
 */
const dessinsRates = new Map<string, { le: number; visuel: number }>();
const DESSIN_REESSAI_MS = 3_600_000;

/**
 * Dessine côté serveur les images manquantes (publications automatiques ou programmées non encore dessinées).
 * Rend le nombre d'images enregistrées ; 0 si le dessin serveur n'est pas disponible (le navigateur prend le relais).
 */
export async function renderPendingImages(
  dbx: DB = defaultDb,
  opts: { postId?: string; limit?: number } = {},
): Promise<number> {
  for (const [id, { le }] of dessinsRates) if (Date.now() - le > DESSIN_REESSAI_MS) dessinsRates.delete(id);
  const rates = opts.postId ? [] : [...dessinsRates];
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      format: P.imageFormat,
      template: V.template,
      content: V.content,
      photo: V.photo,
      visuel: V.updatedAt,
    })
    .from(P)
    .innerJoin(V, eq(V.id, P.visualId))
    .where(
      and(
        isNull(P.image),
        inArray(P.status, [...EDITABLE_STATUSES]),
        opts.postId ? eq(P.id, opts.postId) : undefined,
        ...rates.map(([id, { visuel }]) => or(ne(P.id, id), gt(V.updatedAt, new Date(visuel + 1)))),
      ),
    )
    .orderBy(asc(P.scheduledAt))
    .limit(opts.limit ?? 20);
  let n = 0;
  for (const r of rows) {
    if (!r.format || !isRenderFormat(r.format) || !isTemplate(r.template)) continue;
    try {
      const brand = await loadBrand(r.organizationId, r.establishmentId, dbx);
      const [b] = brand.hasLogo
        ? await dbx
            .select({ logo: schema.studioBrands.logo })
            .from(schema.studioBrands)
            .where(eq(schema.studioBrands.establishmentId, r.establishmentId))
        : [];
      let png: Awaited<ReturnType<typeof renderVisualPng>>;
      try {
        png = await renderVisualPng({
          template: r.template,
          format: r.format,
          content: r.content,
          brand,
          photo: r.photo ?? null,
          logo: b?.logo ?? null,
        });
        if (!png) return n; // dessin serveur indisponible : inutile d'essayer les suivantes
        const size = pngSize(png),
          f = formatOf(r.format);
        if (!size || size.w !== f.w || size.h !== f.h) throw new Error(`taille ${size?.w}x${size?.h}`);
      } catch (e) {
        dessinsRates.set(r.id, { le: Date.now(), visuel: r.visuel.getTime() });
        throw e;
      }
      await dbx.transaction(async (tx) => {
        const done = await tx
          .update(P)
          .set({ image: png, imageMime: "image/png", updatedAt: new Date() })
          .where(and(eq(P.id, r.id), isNull(P.image)))
          .returning({ id: P.id });
        if (done.length) {
          await writeAudit(tx, {
            organizationId: r.organizationId,
            userId: null,
            action: "social.post_image",
            entityType: "social_post",
            entityId: r.id,
            after: { bytes: png.length, format: r.format, renderer: "serveur" },
          });
          n++;
        }
      });
      dessinsRates.delete(r.id);
    } catch (e) {
      console.error("[réseaux sociaux] dessin de l'image", r.id, e);
    }
  }
  return n;
}

/* ──────────────── Statistiques ──────────────── */

export async function socialStats(
  ctx: AccessContext,
  establishmentIds: string[],
  from: string,
  to: string,
  network: SocialNetwork | "all",
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  // Parue sur un seul des deux réseaux : l'autre n'a aucun chiffre à donner, rien ne « manque » de son côté (C04-195).
  const rows = (await listPosts(ctx, establishmentIds, from, to, dbx))
    .filter((r) => r.publishedAt)
    .map((r) => (r.status === "publie" ? r : { ...r, networks: r.networks.filter((n) => r.external[n]) }))
    .filter((r) => (network === "all" ? r.networks.length > 0 : r.networks.includes(network)));
  return { figures: statFigures(rows, { from, to }, network, now), posts: rows };
}

/* ──────────────── Génération automatique ──────────────── */

export async function loadBrand(organizationId: string, establishmentId: string, dbx: DB): Promise<Brand> {
  const B = schema.studioBrands;
  const [e] = await dbx
    .select({
      name: schema.establishments.name,
      addressLine: schema.establishments.addressLine,
      city: schema.establishments.city,
    })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
    );
  const [b] = await dbx
    .select(sansFichiers(B))
    .from(B)
    .where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, organizationId)));
  return {
    name: b?.displayName ?? e?.name ?? "",
    handle: b?.handle ?? null,
    contact: b ? b.contact : [e?.addressLine, e?.city].filter(Boolean).join(", ") || null,
    background: b?.background ?? DEFAULT_BRAND_COLORS.background,
    primary: b?.primary ?? DEFAULT_BRAND_COLORS.primary,
    text: b?.text ?? DEFAULT_BRAND_COLORS.text,
    font: b && isFont(b.font) ? b.font : "classique",
    hasLogo: !!b?.logoMime,
  };
}

type Settings = typeof S.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Crée la publication automatique (et au besoin son visuel) ; rien si la même origine a déjà une publication. */
async function createAutoPost(
  dbx: DB,
  st: Settings,
  o: {
    source: SocialSource;
    sourceKey: string;
    at: Date;
    notAfter?: Date;
    visualId?: string;
    newVisual?: StudioContent;
    format: "carre" | "portrait" | "facebook" | null;
    caption: string;
    mediaIds?: string[];
  },
): Promise<boolean> {
  return dbx.transaction(async (tx: Tx) => {
    const [exists] = await tx
      .select({ id: P.id })
      .from(P)
      .where(and(eq(P.establishmentId, st.establishmentId), eq(P.source, o.source), eq(P.sourceKey, o.sourceKey)));
    if (exists) return false;
    // Anti-répétition (v0.164) : au-delà du nombre de publications par jour réglé, la publication glisse au jour suivant
    // (même heure, 7 jours au plus). Le menu du jour n'a de sens que le jour même : il n'est jamais déplacé.
    if (o.source !== "menu_du_jour") {
      for (let i = 0; i < 7; i++) {
        const day = parisDay(o.at);
        const [n] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(P)
          .where(
            and(
              eq(P.establishmentId, st.establishmentId),
              ne(P.status, "annule"),
              gte(P.scheduledAt, parisInstant(day, "00:00")),
              lt(P.scheduledAt, parisInstant(addDaysIso(day, 1), "00:00")),
            ),
          );
        if ((n?.n ?? 0) < st.maxPostsPerDay) break;
        const next = new Date(o.at.getTime() + 86_400_000);
        if (o.notAfter && next.getTime() >= o.notAfter.getTime()) break; // une annonce de fermeture reste avant la fermeture
        o = { ...o, at: next };
      }
    }
    let visualId = o.visualId ?? null;
    if (o.newVisual) {
      const [v] = await tx
        .insert(V)
        .values({
          organizationId: st.organizationId,
          establishmentId: st.establishmentId,
          template: o.newVisual.template,
          format: o.format ?? "carre",
          title:
            o.newVisual.template === "evenement"
              ? `${o.newVisual.data.title ?? "Événement"} · ${o.newVisual.data.when ?? ""}`.slice(0, 120)
              : (o.newVisual.template === "avis"
                  ? `Avis ${o.newVisual.data.rating} ★${o.newVisual.data.author ? ` de ${o.newVisual.data.author}` : ""}`
                  : "Visuel"
                ).slice(0, 120),
          content: o.newVisual.data as Record<string, unknown>,
          caption: o.caption,
          createdBy: st.updatedBy!,
        })
        .returning({ id: V.id });
      visualId = v!.id;
    }
    // Un avis client repris sur les réseaux est toujours relu par une personne (audit Marketing MK-06).
    const status: SocialStatus = st.requireApproval || o.source === "avis" ? "a_valider" : "planifie";
    const [p] = await tx
      .insert(P)
      .values({
        organizationId: st.organizationId,
        establishmentId: st.establishmentId,
        visualId,
        source: o.source,
        sourceKey: o.sourceKey,
        networks: st.networks,
        caption: withHashtags(o.caption, parseHashtags(st.hashtags)),
        scheduledAt: o.at,
        status,
        imageFormat: o.format,
        publicToken: newToken(),
        mediaIds: o.mediaIds ?? [],
        ...(status === "planifie" ? { approvedAt: new Date() } : {}),
      })
      .onConflictDoNothing()
      .returning({ id: P.id });
    if (!p) return false;
    await writeAudit(tx, {
      organizationId: st.organizationId,
      userId: null,
      action: "social.post_auto",
      entityType: "social_post",
      entityId: p.id,
      after: { source: o.source, sourceKey: o.sourceKey, scheduledAt: o.at.toISOString(), status },
    });
    return true;
  });
}

/**
 * Une passe de génération pour les établissements dont « Publier seul » (Mes photos) est actif (organisations ni de
 * démonstration ni suspendues). Rend le nombre de publications créées. Seule origine depuis la v0.582 : la photothèque.
 * Menu du jour, événements, fermetures et beaux avis automatiques sont retirés (demande de Jonas du 18/12 : « ça sert à
 * rien », on publie depuis l'écran Programmer) ; d'anciens réglages restés cochés en base sont ignorés.
 */
export async function generateAutoPosts(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const O = schema.organizations;
  const list = await dbx
    .select({ s: S })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(and(eq(O.isDemo, false), isNull(O.suspendedAt), isNotNull(S.updatedBy), eq(S.autoPhotos, true)));
  let created = 0;
  for (const { s: st } of list) {
    const before = created;
    try {
      if (st.autoPhotos) {
        // Ma photothèque : une photo tous les 7 / N jours, la moins récemment publiée d'abord (jamais deux fois avant d'avoir tout publié).
        const gap = Math.max(1, Math.floor(7 / st.photosPerWeek));
        const [last] = await dbx
          .select({ at: P.scheduledAt })
          .from(P)
          .where(and(eq(P.establishmentId, st.establishmentId), eq(P.source, "photo"), ne(P.status, "annule")))
          .orderBy(desc(P.scheduledAt))
          .limit(1);
        const at = nextSlot(now, st.photoTime);
        if (!last || parisDay(last.at) <= addDaysIso(parisDay(at), -gap)) {
          for (const ph of await socialPhotoQueue(st.organizationId, st.establishmentId, dbx, PHOTOS_ESSAYEES)) {
            const [m] = await dbx.select({ data: M.data, mime: M.mime }).from(M).where(eq(M.id, ph.id));
            if (!m || !(await toJpeg(m.data, m.mime))) continue; // photo illisible : la suivante
            const subject = photoSubject(ph.title);
            const caption = subject ? `${subject}. À très vite !` : "À très vite chez nous !";
            if (
              await createAutoPost(dbx, st, {
                source: "photo",
                sourceKey: `${ph.id}:${parisDay(at)}`,
                at,
                format: null,
                caption,
                mediaIds: [ph.id],
              })
            )
              created++;
            break;
          }
        }
      }
    } catch (e) {
      console.error("[réseaux sociaux] génération", st.establishmentId, e);
    }
    // Cloche : les personnes qui peuvent valider sont prévenues des publications préparées (une notification par passe).
    if (created > before && st.requireApproval) {
      try {
        const to = await marketingManagers(st.organizationId, st.establishmentId, dbx);
        const n = created - before;
        await notify(dbx, st.organizationId, to, {
          kind: "social_a_valider",
          establishmentId: st.establishmentId,
          title: `${n} publication${n > 1 ? "s" : ""} Instagram / Facebook à valider`,
          body: `${n > 1 ? "Préparées" : "Préparée"} automatiquement par ALTAIR : relisez puis validez ou écartez.`,
          href: "/instagram",
        });
      } catch (e) {
        console.error("[réseaux sociaux] notification", e);
      }
    }
  }
  return created;
}

/**
 * Photos de la photothèque pour Instagram et Facebook (même base que Google, sans les photos de produits) : d'abord celles
 * jamais publiées sur les réseaux pour cet établissement, puis celles dont la dernière publication est la plus ancienne.
 */
async function socialPhotoQueue(organizationId: string, establishmentId: string, dbx: DB, limit: number) {
  // Dernière publication de chaque photo, calculée une fois pour toutes (et non photo par photo).
  const uses = sql`(SELECT u.media_id, max(sp.scheduled_at) AS last_use FROM social_posts sp CROSS JOIN LATERAL unnest(sp.media_ids) AS u(media_id) WHERE sp.organization_id = ${organizationId} AND sp.establishment_id = ${establishmentId} AND sp.status <> 'annule' GROUP BY u.media_id) AS uses`;
  const lastUse = sql<Date | null>`uses.last_use`;
  return dbx
    .select({ id: M.id, title: M.title, createdAt: M.createdAt, lastUse })
    .from(M)
    .leftJoin(uses, sql`uses.media_id = ${M.id}`)
    .where(
      and(
        eq(M.organizationId, organizationId),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId)),
      ),
    )
    .orderBy(sql`${lastUse} ASC NULLS FIRST`, asc(M.createdAt), asc(M.id))
    .limit(limit);
}

/** Photos essayées pour une publication automatique : dix fichiers illisibles en tête arrêtaient tout (C12-093). */
const PHOTOS_ESSAYEES = 60;

/** Page « Mes photos » d'Instagram et Facebook : photos dans l'ordre où ALTAIR les prendra, et dernière publication. */
export async function socialPhotoLibrary(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await socialPhotoQueue(ctx.organizationId, e.id, dbx, PHOTO_LIBRARY_MAX);
  const photos = rows.map((r, i) => ({
    id: r.id,
    title: r.title,
    subject: photoSubject(r.title),
    url: `/media/${r.id}`,
    lastUse: r.lastUse ? new Date(r.lastUse) : null,
    createdAt: r.createdAt,
    rank: i + 1,
  }));
  return { photos, unused: photos.filter((p) => !p.lastUse).length };
}

/* ──────────────── Publication et statistiques (planificateur) ──────────────── */

/** Personnes à prévenir : celles qui gèrent le marketing de cet établissement (droits personnels compris). */
const marketingManagers = async (organizationId: string, establishmentId: string, dbx: DB | Tx) =>
  (await membersWithAccess(dbx, organizationId, establishmentId))
    .filter((m) => m.access && hasPermission(m.subject, "marketing.manage"))
    .map((m) => m.id);

/** Attente entre deux lectures de l'état d'un conteneur Instagram. */
const publishWait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const AWAITING_ACCESS =
  "En attente d'accès Meta : rien n'est publié tant que l'application Meta n'est pas validée et reliée.";

/** Au-delà, une publication restée en attente n'est plus envoyée d'elle-même (même règle que les actualités Google). */
export const MAX_LATE_HOURS = 24;
export const TOO_LATE = `Non parue dans les ${MAX_LATE_HOURS} h suivant l'heure prévue : ALTAIR ne l'enverra pas en retard. Changez sa date, ou demandez un nouvel essai pour la publier maintenant.`;
/** Envois par passe ; une publication en attente (accès, image) ne compte pas : elle ne retient jamais les suivantes. */
const SENDS_PER_PASS = 50;

/**
 * Publications restées en attente plus de 24 h (C12-040) : le jour où Meta était relié, toutes partaient d'un coup, même
 * vieilles de plusieurs mois. Elles passent en échec, avec une notification par établissement ; rien n'est effacé. Une
 * publication validée, modifiée ou relancée depuis moins de 24 h garde sa chance.
 */
async function expireLatePosts(now: Date, dbx: DB) {
  const O = schema.organizations;
  const before = new Date(now.getTime() - MAX_LATE_HOURS * 3_600_000);
  const late = and(eq(P.status, "planifie"), lt(P.scheduledAt, before), lt(P.updatedAt, before));
  const places = await dbx
    .selectDistinct({ organizationId: P.organizationId, establishmentId: P.establishmentId })
    .from(P)
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(and(late, eq(O.isDemo, false), isNull(O.suspendedAt)));
  let expired = 0;
  const suite = chacun("publications en retard");
  for (const e of places)
    await suite.essayer(`établissement ${e.establishmentId}`, () =>
      dbx.transaction(async (tx) => {
        const rows = await tx
          .update(P)
          .set({
            // Déjà parue sur un réseau : « publiée en partie », comme après les essais épuisés.
            status: sql`CASE WHEN ${P.external} ?| ${P.networks} THEN 'partiel' ELSE 'echec' END`,
            // Envoi interrompu : « regardez sur le réseau », jamais « demandez un nouvel essai » (C12-054).
            lastError: sql`CASE WHEN ${EN_DOUTE} THEN ${UNCERTAIN} ELSE ${TOO_LATE} END`,
            updatedAt: now,
          })
          .where(and(late, eq(P.organizationId, e.organizationId), eq(P.establishmentId, e.establishmentId)))
          .returning({ id: P.id, status: P.status, networks: P.networks, doute: sql<boolean>`${EN_DOUTE}` });
        if (!rows.length) return;
        for (const r of rows)
          await writeAudit(tx, {
            organizationId: e.organizationId,
            userId: null,
            action: "social.post_expire",
            entityType: "social_post",
            entityId: r.id,
            after: { status: r.status, reason: "late" },
          });
        await notify(tx, e.organizationId, await marketingManagers(e.organizationId, e.establishmentId, tx), {
          kind: "social_echec",
          establishmentId: e.establishmentId,
          title: rows.length > 1 ? `${rows.length} publications non parues à temps` : "Publication non parue à temps",
          body: rows.some((r) => r.doute)
            ? "Une publication est peut-être déjà en ligne : regardez sur le réseau avant de demander un nouvel essai. Rien n'est envoyé en retard."
            : "L'heure prévue est passée depuis plus d'un jour : rien n'est envoyé en retard. Changez la date ou demandez un nouvel essai.",
          href:
            rows.length > 1
              ? `/${rows.some((r) => r.networks.includes("instagram")) ? "instagram" : "facebook"}#en-echec`
              : `/reseaux-sociaux/${rows[0]!.id}`,
        });
        expired += rows.length;
      }),
    );
  return { expired, suite };
}

/**
 * Publie les publications planifiées dont l'heure est passée. Sans connexion Meta vérifiée : rien n'est envoyé, la
 * publication reste planifiée avec la mention « en attente d'accès ». Erreur passagère : nouvel essai à la passe
 * suivante, jusqu'à 3 essais. Un réseau déjà publié n'est jamais republié. Toujours en attente après 24 h : elle ne part
 * plus d'elle-même (`expireLatePosts`).
 */
export async function runSocialPublisher(
  now = new Date(),
  appUrl: string | null,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  const O = schema.organizations;
  const late = await expireLatePosts(now, dbx);
  const limite = new Date(now.getTime() - MAX_LATE_HOURS * 3_600_000);
  const aEnvoyer = and(
    eq(P.status, "planifie"),
    lte(P.scheduledAt, now),
    lt(P.attempts, MAX_ATTEMPTS),
    // En retard de plus de 24 h : jamais envoyée, même si son passage en échec n'a pas pu s'écrire (C12-047).
    or(gte(P.scheduledAt, limite), gte(P.updatedAt, limite)),
  );
  const due = await dbx
    .select({ id: P.id, establishmentId: P.establishmentId })
    .from(P)
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(and(aEnvoyer, eq(O.isDemo, false), isNull(O.suspendedAt)))
    .orderBy(asc(P.scheduledAt));
  const out = { published: 0, waiting: 0, failed: 0, expired: late.expired };
  const publier = async (id: string) => {
    // Relue juste avant l'envoi (C12-046) : annulée, corrigée ou déplacée pendant l'envoi des précédentes, c'est son état
    // actuel qui compte, pas celui du début de la passe.
    const [p] = await dbx
      .select({
        id: P.id,
        organizationId: P.organizationId,
        establishmentId: P.establishmentId,
        networks: P.networks,
        caption: P.caption,
        publicToken: P.publicToken,
        kind: P.kind,
        mediaIds: P.mediaIds,
        videoToken: sql<
          string | null
        >`(SELECT sv.public_token FROM social_videos sv WHERE sv.id = ${sql`${P.videoId}`} AND sv.status = 'pret')`,
        hasImage: sql<boolean>`${P.image} IS NOT NULL`,
        external: P.external,
        attempts: P.attempts,
        lastError: P.lastError,
        updatedAt: P.updatedAt,
      })
      .from(P)
      .where(and(eq(P.id, id), aEnvoyer));
    if (!p) return;
    // Annulée, corrigée ou déplacée depuis cette lecture (C12-054) : plus rien ne part de l'ancienne version.
    const planifiee = and(eq(P.id, p.id), eq(P.status, "planifie"), inchangee(p.updatedAt));
    const conn = await activeConnection(p.organizationId, p.establishmentId, dbx);
    const wait = async (msg: string) => {
      if (p.lastError !== msg) await dbx.update(P).set({ lastError: msg }).where(planifiee);
      out.waiting++;
    };
    if (!conn) {
      await wait(AWAITING_ACCESS);
      return;
    }
    const reel = p.kind === "reel";
    if (reel && !p.videoToken) {
      await wait("Vidéo effacée ou incomplète : programmez-la de nouveau.");
      return;
    }
    if (!reel && !p.hasImage && !p.mediaIds.length) {
      await wait(
        "Image pas encore dessinée : ouvrez le calendrier des réseaux sociaux sur un ordinateur ou une tablette pour la préparer.",
      );
      return;
    }
    if (!appUrl) {
      await wait("Adresse publique du site inconnue (APP_URL) : Meta ne peut pas lire l'image.");
      return;
    }
    const kind: Exclude<PostKind, "reel"> = isPostKind(p.kind) && p.kind !== "reel" ? p.kind : "post";
    const count = p.mediaIds.length || 1;
    const imageUrls = Array.from(
      { length: count },
      (_, i) => `${appUrl}/api/social/image/${p.publicToken}${i ? `?n=${i + 1}` : ""}`,
    );
    const { [SENDING]: interrompu, ...external } = p.external;
    if (interrompu?.at && now.getTime() - Date.parse(interrompu.at) < SENDING_MINUTES * 60_000) {
      out.waiting++;
      return;
    }
    if (interrompu) external[doute(interrompu.id)] = interrompu;
    const errors: string[] = [];
    let retryable = false;
    const videoUrl = reel ? `${appUrl}/api/social/video/${p.videoToken}` : "";
    let pending = false;
    for (const n of p.networks as SocialNetwork[]) {
      if (external[n]) continue;
      const reseau = n === "instagram" ? "Instagram" : "Facebook";
      if (external[doute(n)]) {
        errors.push(`${reseau} : ${UNCERTAIN}`);
        continue;
      }
      // Réservée avant l'envoi. Annulée ou corrigée pendant l'envoi sur l'autre réseau : celui-ci n'est pas envoyé.
      const [reservee] = await dbx
        .update(P)
        .set({ external: { ...external, [SENDING]: { id: n, at: new Date().toISOString() } } })
        .where(planifiee)
        .returning({ id: P.id });
      if (!reservee) {
        errors.push(`${reseau} : annulée ou modifiée avant l'envoi.`);
        break;
      }
      try {
        if (reel && n === "instagram") {
          // Reel : Instagram prépare la vidéo ; conteneur gardé pour le passage suivant s'il n'est pas prêt.
          const deja = external[REEL_CONTAINER];
          const autreCompte = !!deja?.compte && deja.compte !== conn.igUserId;
          const r = await publishInstagramReel(
            conn,
            videoUrl,
            p.caption,
            deja && !autreCompte
              ? { id: deja.id, perime: !!deja.legende && deja.legende !== empreinte(p.caption) }
              : null,
            fetcher,
            publishWait,
          );
          if ("pending" in r) {
            external[REEL_CONTAINER] = {
              id: r.pending,
              legende: empreinte(p.caption),
              ...(conn.igUserId ? { compte: conn.igUserId } : {}),
            };
            pending = true;
          } else {
            external[n] = r;
            delete external[REEL_CONTAINER];
          }
        } else if (reel) external[n] = await publishFacebookVideo(conn, videoUrl, p.caption, fetcher);
        else
          external[n] =
            n === "instagram"
              ? await publishInstagram(conn, imageUrls, p.caption, kind, fetcher, publishWait)
              : await publishFacebook(conn, imageUrls, p.caption, kind, fetcher);
        // Gardé tout de suite : si le serveur s'arrête pendant le réseau suivant, celui-ci n'est pas publié une 2e fois.
        if (external[n]) await dbx.update(P).set({ external }).where(eq(P.id, p.id));
      } catch (e) {
        const me = e instanceof MetaError ? e : new MetaError("Erreur technique pendant la publication.", true);
        if (!(e instanceof MetaError)) console.error("[réseaux sociaux] publication", p.id, e);
        errors.push(`${reseau} : ${me.message}`);
        retryable ||= me.retryable;
        // Vidéo refusée ou expirée : relire le même conteneur échouerait toujours, le prochain essai en prépare un autre.
        if ([REEL_EXPIRE, REEL_ILLISIBLE].includes(me.message)) delete external[REEL_CONTAINER];
        if (me.message === UNCERTAIN) external[doute(n)] = { id: n, at: new Date().toISOString() };
      }
    }
    /**
     * La personne a annulé ou modifié la publication pendant l'envoi : sa version reste. On garde seulement ce qui est paru
     * (ou en doute) ; une publication entièrement parue est « publiée », car elle est visible.
     */
    const garderParutions = () =>
      dbx.transaction(async (tx) => {
        const [cur] = await tx
          .select({ status: P.status, networks: P.networks })
          .from(P)
          .where(eq(P.id, p.id))
          .for("update");
        if (!cur) return null;
        const parue = cur.networks.some((n) => external[n]);
        const status = cur.networks.every((n) => external[n])
          ? "publie"
          : cur.status !== "planifie" && parue
            ? "partiel"
            : cur.status;
        await tx
          .update(P)
          .set({
            external,
            status,
            ...(status === "planifie" ? {} : { lastError: errors.join(" · ") || null, updatedAt: new Date() }),
            ...(status !== "planifie" && parue ? { publishedAt: now } : {}),
          })
          .where(eq(P.id, p.id));
        return status;
      });
    // Vidéo encore en préparation chez Instagram (et rien en erreur) : pas un essai de plus, on repasse plus tard.
    if (pending && !errors.length) {
      const [gardee] = await dbx
        .update(P)
        .set({
          external,
          lastError: "Instagram prépare la vidéo : publication au prochain passage.",
          updatedAt: new Date(),
        })
        .where(planifiee)
        .returning({ id: P.id });
      if (!gardee) await garderParutions();
      out.waiting++;
      return;
    }
    // Vidéo encore en préparation et l'autre réseau en erreur : elle n'est pas abandonnée (C12-054).
    retryable ||= pending;
    const attempts = p.attempts + 1;
    const allDone = p.networks.every((n) => external[n]);
    const anyDone = p.networks.some((n) => external[n]);
    const prevu: SocialStatus = allDone
      ? "publie"
      : retryable && attempts < MAX_ATTEMPTS
        ? "planifie"
        : anyDone
          ? "partiel"
          : "echec";
    const [ecrite] = await dbx
      .update(P)
      .set({
        external,
        attempts,
        status: prevu,
        lastError: errors.join(" · ") || null,
        publishedAt: anyDone ? now : null,
        updatedAt: new Date(),
      })
      .where(planifiee)
      .returning({ id: P.id });
    const status = ecrite ? prevu : await garderParutions();
    const enDoute = p.networks.some((n) => external[doute(n)]);
    // Supprimée, ou annulée sans que rien ne soit paru : rien à signaler.
    if (!status || (!ecrite && !anyDone && !enDoute)) return;
    await writeAudit(dbx, {
      organizationId: p.organizationId,
      userId: null,
      action: "social.post_publish",
      entityType: "social_post",
      entityId: p.id,
      after: { status, networks: p.networks.filter((n) => external[n]), errors },
    });
    if (status === "publie") out.published++;
    else if (status !== "planifie") {
      out.failed++;
      try {
        await notify(dbx, p.organizationId, await marketingManagers(p.organizationId, p.establishmentId, dbx), {
          kind: "social_echec",
          establishmentId: p.establishmentId,
          title: anyDone ? "Publication parue sur un seul réseau" : "Publication non parue",
          body: errors.join(" · ") || "La publication n'a pas pu être envoyée.",
          href: `/reseaux-sociaux/${p.id}`,
        });
      } catch (e) {
        console.error("[réseaux sociaux] notification", e);
      }
    }
  };
  // Une publication en échec inattendu ne retient pas celles des autres restaurants (C12-038).
  const suite = chacun("publications");
  let faites = 0;
  for (const p of due) {
    if (faites - out.waiting >= SENDS_PER_PASS) break;
    await suite.essayer(`publication ${p.id}`, () => publier(p.id), p.establishmentId);
    faites++;
  }
  suite.conclure();
  late.suite.conclure();
  return out;
}

/** Relit chez Meta les statistiques des publications des 30 derniers jours (au plus toutes les 6 heures). */
export async function refreshSocialStats(
  now = new Date(),
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<number> {
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      kind: P.kind,
      external: P.external,
      stats: P.stats,
    })
    .from(P)
    .where(
      and(
        inArray(P.status, ["publie", "partiel"]),
        gte(P.publishedAt, new Date(now.getTime() - 30 * 86_400_000)),
        sql`(${P.statsAt} IS NULL OR ${P.statsAt} < ${new Date(now.getTime() - 6 * 3_600_000)})`,
        // Meta débranché : rien à relire, et ces publications prenaient les 50 places de chaque passe (C12-041).
        exists(
          dbx
            .select({ un: sql`1` })
            .from(IC)
            .where(
              and(
                eq(IC.organizationId, P.organizationId),
                eq(IC.establishmentId, P.establishmentId),
                eq(IC.provider, META_PROVIDER),
                eq(IC.status, "connected"),
                isNotNull(IC.secretEnc),
              ),
            ),
        ),
        organisationOuverte(P.organizationId),
      ),
    )
    .orderBy(sql`${P.statsAt} ASC NULLS FIRST`, asc(P.id))
    .limit(50);
  let n = 0;
  for (const r of rows) {
    const conn = await activeConnection(r.organizationId, r.establishmentId, dbx);
    if (!conn) continue;
    const stats = { ...r.stats };
    for (const [net, ext] of Object.entries(r.external)) {
      if (net !== "instagram" && net !== "facebook") continue;
      try {
        stats[net] =
          net === "instagram"
            ? await instagramStats(conn, ext.id, fetcher, r.kind)
            : await facebookStats(conn, ext.id, fetcher);
      } catch (e) {
        if (!(e instanceof MetaError)) console.error("[réseaux sociaux] statistiques", r.id, e);
      }
    }
    await dbx.update(P).set({ stats, statsAt: now }).where(eq(P.id, r.id));
    n++;
  }
  return n;
}

/** Libellé lisible de l'origine. */
export const sourceText = (s: string) => (SOCIAL_SOURCES as Record<string, string>)[s] ?? s;
