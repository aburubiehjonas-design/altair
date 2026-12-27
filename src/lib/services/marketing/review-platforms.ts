/**
 * « Mes notes partout » (v0.396) : tableau des notes par plateforme, liens d'avis, QR code « équilibré ».
 * Google : note et nombre d'avis lus par l'API Business Profile (synchronisation des avis, relevé du jour gardé ici).
 * Autres plateformes : pas d'API ouverte aux restaurants (INTEGRATION_REGISTRY.md) → note recopiée, jamais lue sur le site.
 * Droits : `reviews.view` (lecture), `reviews.manage` (liens, notes, mode du QR).
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { Tx } from "@/lib/services/marketing/google-review-cleanup";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  RATING_PLATFORMS,
  cleanUrl,
  combinedRating,
  isPlatform,
  isQrMode,
  isStale,
  parseCount,
  parseRating,
  pickQrPlatform,
  ratingDelta,
  ratingFromApi,
  type PlatformCode,
  type QrCandidate,
  type QrMode,
} from "@/lib/reputation/platforms";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  establishmentConnection,
  googleReviewUri,
  type GoogleEstConfig,
} from "@/lib/services/marketing/google-connection";
import { pagesFromLinks, recognizePage, searchUrl } from "@/lib/reputation/find-page";
import { DomainError } from "@/lib/errors";
import { logged } from "@/lib/fallback";

export class PlatformError extends DomainError {}
const P = schema.reviewPlatforms;
const R = schema.reviewPlatformRatings;
const S = schema.reputationSettings;
const SCANS = schema.reviewQrScans;
const TOKEN_RE = /^[\w-]{16,64}$/;

export type PlatformRow = {
  code: PlatformCode;
  label: string;
  manageUrl: string;
  qrAllowed: boolean;
  qrWhy: string | null;
  reviewHint: string | null;
  pageUrl: string | null;
  reviewUrl: string | null;
  inQr: boolean;
  rating: string | null;
  count: number | null;
  recordedOn: string | null;
  origin: "google" | "saisie" | null;
  delta: string | null;
  stale: boolean;
  auto: boolean;
  /** Page retrouvée automatiquement (fiche Google ou page Facebook reliée), à confirmer d'un clic ; null si déjà enregistrée. */
  found: string | null;
  foundFrom: "google" | "facebook" | null;
  /** Recherche Google déjà remplie avec le nom et l'adresse du restaurant (« Trouver ma page »). */
  searchUrl: string | null;
};

/** Note Google telle que Google la calcule (fiche reliée), sinon null. */
function googleLive(conn: Awaited<ReturnType<typeof establishmentConnection>>) {
  if (!conn || conn.status === "disabled") return null;
  const cfg = (conn.publicConfig ?? {}) as GoogleEstConfig;
  if (!cfg.locationName || !cfg.rating) return null;
  const rating = ratingFromApi(cfg.rating.average);
  return rating ? { rating, count: cfg.rating.total, on: todayParis(new Date(cfg.rating.at)) } : null;
}

async function loadAll(organizationId: string, establishmentId: string, today: string, dbx: DB | Tx) {
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 400 * 86_400_000).toISOString().slice(0, 10);
  const [profiles, ratings, [settings], conn] = await Promise.all([
    dbx
      .select()
      .from(P)
      .where(and(eq(P.establishmentId, establishmentId), eq(P.organizationId, organizationId))),
    dbx
      .select({
        platform: R.platform,
        recordedOn: R.recordedOn,
        rating: R.rating,
        count: R.reviewCount,
        origin: R.origin,
      })
      .from(R)
      .where(
        and(eq(R.establishmentId, establishmentId), eq(R.organizationId, organizationId), gte(R.recordedOn, since)),
      )
      .orderBy(desc(R.recordedOn)),
    dbx
      .select({ reviewUrl: S.reviewUrl, qrMode: S.qrMode, qrToken: S.qrToken })
      .from(S)
      .where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, organizationId))),
    establishmentConnection(organizationId, establishmentId, dbx),
  ]);
  const live = googleLive(conn);
  const cfg = (conn && conn.status !== "disabled" ? (conn.publicConfig ?? {}) : {}) as GoogleEstConfig;
  const info = cfg.insights?.info ?? null;
  const fromGoogle = pagesFromLinks(info?.links);
  const [[est], [meta]] = await Promise.all([
    dbx
      .select({
        name: schema.establishments.name,
        addressLine: schema.establishments.addressLine,
        postalCode: schema.establishments.postalCode,
        city: schema.establishments.city,
      })
      .from(schema.establishments)
      .where(
        and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, organizationId)),
      ),
    dbx
      .select({ cfg: schema.integrationConnections.publicConfig, status: schema.integrationConnections.status })
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, organizationId),
          eq(schema.integrationConnections.provider, "meta"),
          eq(schema.integrationConnections.establishmentId, establishmentId),
        ),
      ),
  ]);
  // Nom et adresse : ceux de la fiche Google reliée d'abord (tels que les clients les voient), sinon ceux de l'établissement.
  const place = {
    name: info?.title ?? cfg.title ?? est?.name ?? null,
    address:
      info?.address ??
      cfg.address ??
      ([est?.addressLine, [est?.postalCode, est?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null),
  };
  const fbPageId = meta && meta.status !== "disabled" ? (meta.cfg as { pageId?: unknown } | null)?.pageId : null;
  const fromMeta =
    typeof fbPageId === "string" && /^\d{3,30}$/.test(fbPageId)
      ? `https://www.facebook.com/profile.php?id=${fbPageId}`
      : null;
  const googleReviewUrl = googleReviewUri(conn) ?? settings?.reviewUrl ?? null;
  const rows: PlatformRow[] = RATING_PLATFORMS.map((p) => {
    const prof = profiles.find((x) => x.platform === p.code);
    const hist = ratings.filter((x) => x.platform === p.code);
    const last = hist[0] ?? null;
    const isLive = p.code === "google" && !!live;
    const rating = isLive ? live!.rating : last ? String(last.rating) : null;
    const ref = isLive ? live!.on : (last?.recordedOn ?? null);
    // Tendance : comparée au relevé d'au moins une semaine plus tôt.
    const before = ref ? hist.find((h) => daysAgo(h.recordedOn, ref) >= 7) : undefined;
    return {
      code: p.code,
      label: p.label,
      manageUrl: p.manageUrl,
      qrAllowed: p.qr,
      qrWhy: p.qrWhy ?? null,
      reviewHint: p.reviewHint ?? null,
      pageUrl: prof?.pageUrl ?? null,
      reviewUrl: p.code === "google" ? googleReviewUrl : (prof?.reviewUrl ?? null),
      inQr: prof?.inQr ?? true,
      rating,
      count: isLive ? live!.count : (last?.count ?? null),
      recordedOn: isLive ? live!.on : (last?.recordedOn ?? null),
      origin: isLive ? "google" : last ? (last.origin as "google" | "saisie") : null,
      delta: ratingDelta(rating, before ? String(before.rating) : null),
      stale: isLive ? false : isStale(last?.recordedOn ?? null, today),
      auto: isLive,
      ...(() => {
        if (p.code === "google" || prof?.pageUrl) return { found: null, foundFrom: null, searchUrl: null };
        const g = fromGoogle[p.code];
        const found = g ?? (p.code === "facebook" ? fromMeta : null);
        return {
          found,
          foundFrom: g ? ("google" as const) : found ? ("facebook" as const) : null,
          searchUrl: searchUrl(p.code, place),
        };
      })(),
    };
  });
  return { rows, settings: settings ?? null, googleLinked: !!live };
}
const daysAgo = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

const candidates = (rows: PlatformRow[]): QrCandidate[] =>
  rows.map((r) => ({ code: r.code, reviewUrl: r.reviewUrl, inQr: r.inQr, count: r.count, rating: r.rating }));

/** Scans du QR code « équilibré » sur 30 jours, par plateforme où le client a été envoyé. */
async function scansOf30Days(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const since = new Date(Date.parse(`${today}T12:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const scans = await dbx
    .select({ platform: SCANS.platform, n: sql<number>`sum(${SCANS.scans})::int` })
    .from(SCANS)
    .where(
      and(
        eq(SCANS.establishmentId, establishmentId),
        eq(SCANS.organizationId, ctx.organizationId),
        gte(SCANS.day, since),
      ),
    )
    .groupBy(SCANS.platform);
  return scans.map((s) => ({ platform: s.platform, scans: Number(s.n) }));
}

/** Tableau « Mes notes partout » d'un établissement. */
export async function platformBoard(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  origin: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { rows, settings, googleLinked } = await loadAll(ctx.organizationId, establishmentId, today, dbx);
  const mode: QrMode = settings && isQrMode(settings.qrMode) ? settings.qrMode : "equilibre";
  const target =
    mode === "google"
      ? (rows.find((r) => r.code === "google" && r.reviewUrl) ?? null)
      : (() => {
          const c = pickQrPlatform(candidates(rows));
          return c ? rows.find((r) => r.code === c.code)! : null;
        })();
  const qrUrl = qrLink(mode, settings?.qrToken ?? null, rows, origin);
  return {
    rows,
    googleLinked,
    combined: combinedRating(rows),
    mode,
    target,
    qrUrl,
    scans30: await scansOf30Days(ctx, establishmentId, today, dbx),
    toUpdate: rows.filter((r) => !r.auto && (r.pageUrl || r.rating) && r.stale).length,
  };
}

/**
 * Lien encodé dans le QR code d'avis : en mode « équilibré », dès que deux plateformes ou plus ont leur lien d'avis,
 * l'adresse ALTAIR /avis/<jeton> (qui choisit la plateforme à chaque scan) ; sinon le lien Google direct (comme avant).
 */
export function qrLink(
  mode: QrMode,
  token: string | null,
  rows: Pick<PlatformRow, "code" | "reviewUrl" | "inQr" | "qrAllowed">[],
  origin: string | null,
): string | null {
  const usable = rows.filter((r) => r.reviewUrl && r.inQr && r.qrAllowed);
  const google = rows.find((r) => r.code === "google")?.reviewUrl ?? null;
  // « Toujours Google » sans lien Google (compte déconnecté) : les autres sites prennent le relais, sinon plus de QR code.
  if ((mode === "equilibre" || !google) && token && origin && usable.length >= 2) return `${origin}/avis/${token}`;
  return google ?? (usable.length === 1 ? usable[0]!.reviewUrl : null);
}

/** Lien du QR code pour la page « Lien et QR code » et la carte d'avis imprimée. */
export async function reviewQrUrl(
  ctx: AccessContext,
  establishmentId: string,
  origin: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { rows, settings } = await loadAll(ctx.organizationId, establishmentId, todayParis(), dbx);
  return qrLink(
    settings && isQrMode(settings.qrMode) ? settings.qrMode : "equilibre",
    settings?.qrToken ?? null,
    rows,
    origin,
  );
}

/** Choix du QR code d'avis : proposé seulement si plusieurs plateformes ont leur lien (page « Lien et QR code d'avis »). */
export async function reviewQrChoice(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { rows, settings } = await loadAll(ctx.organizationId, establishmentId, todayParis(), dbx);
  const usable = rows.filter((r) => r.reviewUrl && r.inQr && r.qrAllowed);
  if (usable.length < 2 || !usable.some((r) => r.code === "google")) return null;
  const scans = await scansOf30Days(ctx, establishmentId, todayParis(), dbx);
  return {
    // Comptés depuis la v0.396, mais aucun écran ne les montrait plus (C04-280).
    scans: rows
      .map((r) => ({ label: r.label, scans: scans.find((x) => x.platform === r.code)?.scans ?? 0 }))
      .filter((x) => x.scans > 0)
      .sort((a, b) => b.scans - a.scans),
    mode: (settings && isQrMode(settings.qrMode) ? settings.qrMode : "equilibre") as QrMode,
    // Google est lu tout seul ; ailleurs le nombre d'avis a été relevé à la main : son jour est dit.
    platforms: usable.map((r) => ({
      label: r.label,
      count: r.count,
      recordedOn: r.auto || r.count === null ? null : r.recordedOn,
    })),
  };
}

async function ensureToken(tx: Tx, ctx: AccessContext, establishmentId: string) {
  await tx
    .insert(S)
    .values({
      establishmentId,
      organizationId: ctx.organizationId,
      qrToken: randomBytes(12).toString("base64url"),
      updatedBy: ctx.userId,
    })
    .onConflictDoUpdate({
      target: S.establishmentId,
      set: { qrToken: sql`coalesce(${S.qrToken}, excluded.qr_token)` },
    });
}

/** Liens d'une plateforme (page publique, « laisser un avis ») et présence dans le QR code. */
export async function savePlatform(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  input: { pageUrl?: string | null; reviewUrl?: string | null; inQr?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isPlatform(code) || code === "google") throw new PlatformError("Plateforme invalide.");
  const pageUrl = cleanUrl(input.pageUrl),
    reviewUrl = cleanUrl(input.reviewUrl);
  if (pageUrl === undefined || reviewUrl === undefined)
    throw new PlatformError("Lien invalide : il doit commencer par https://");
  // Lien « laisser un avis » vide : déduit de la page quand c'est possible (Tripadvisor, Facebook).
  const derived = pageUrl ? recognizePage(code, pageUrl) : null;
  const v = { pageUrl, reviewUrl: reviewUrl ?? derived?.reviewUrl ?? null, inQr: input.inQr ?? true };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(P)
      .values({ establishmentId, organizationId: ctx.organizationId, platform: code, ...v, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: [P.establishmentId, P.platform],
        set: { ...v, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    if (v.reviewUrl) await ensureToken(tx, ctx, establishmentId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review_platform.save",
      entityType: "establishment",
      entityId: establishmentId,
      after: { platform: code, ...v },
    });
  });
}

/**
 * « C'est ma page » (page retrouvée ou collée) : l'adresse doit être une page de restaurant de cette plateforme ; le lien
 * « laisser un avis » en est déduit (Tripadvisor, Facebook) si aucun n'était enregistré. Présence dans le QR inchangée.
 */
export async function confirmPage(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  rawUrl: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isPlatform(code) || code === "google") throw new PlatformError("Plateforme invalide.");
  const label = RATING_PLATFORMS.find((p) => p.code === code)!.label;
  const r = recognizePage(code, rawUrl);
  if (!r) throw new PlatformError(`Ce lien n'est pas une page de restaurant ${label}.`);
  await dbx.transaction(async (tx) => {
    const [prev] = await tx
      .select({ reviewUrl: P.reviewUrl })
      .from(P)
      .where(
        and(eq(P.establishmentId, establishmentId), eq(P.organizationId, ctx.organizationId), eq(P.platform, code)),
      );
    const reviewUrl = prev?.reviewUrl ?? r.reviewUrl;
    await tx
      .insert(P)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        platform: code,
        pageUrl: r.pageUrl,
        reviewUrl,
        inQr: true,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [P.establishmentId, P.platform],
        set: { pageUrl: r.pageUrl, reviewUrl, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    if (reviewUrl) await ensureToken(tx, ctx, establishmentId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review_platform.page",
      entityType: "establishment",
      entityId: establishmentId,
      after: { platform: code, pageUrl: r.pageUrl, reviewUrl },
    });
  });
  return r;
}

/** Note du jour recopiée depuis la plateforme (un relevé par jour : le dernier remplace celui du jour). */
export async function recordRating(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  input: { rating: string; count: string },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isPlatform(code)) throw new PlatformError("Plateforme invalide.");
  const rating = parseRating(input.rating);
  if (!rating) throw new PlatformError("Note invalide (entre 1 et 5, ex. 4,5).");
  const count = parseCount(input.count);
  if (count === undefined) throw new PlatformError("Nombre d'avis invalide.");
  if (code === "google" && googleLive(await establishmentConnection(ctx.organizationId, establishmentId, dbx)))
    throw new PlatformError("La note Google est lue automatiquement.");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(R)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        platform: code,
        recordedOn: today,
        rating,
        reviewCount: count,
        origin: "saisie",
        createdBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [R.establishmentId, R.platform, R.recordedOn],
        set: { rating, reviewCount: count, origin: "saisie", createdBy: ctx.userId },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review_platform.rating",
      entityType: "establishment",
      entityId: establishmentId,
      after: { platform: code, rating, count, day: today },
    });
  });
}

export async function setQrMode(ctx: AccessContext, establishmentId: string, mode: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isQrMode(mode)) throw new PlatformError("Choix invalide.");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(S)
      .values({ establishmentId, organizationId: ctx.organizationId, qrMode: mode, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: S.establishmentId,
        set: { qrMode: mode, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    if (mode === "equilibre") await ensureToken(tx, ctx, establishmentId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review_platform.qr_mode",
      entityType: "establishment",
      entityId: establishmentId,
      after: { mode },
    });
  });
}

/** Relevé du jour de la note Google (synchronisation des avis) : sert à la tendance du tableau. */
export async function recordGoogleRating(
  tx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  r: { average: number; total: number },
  now: Date,
) {
  const rating = ratingFromApi(r.average);
  if (!rating || !Number.isInteger(r.total) || r.total < 0) return;
  await tx
    .insert(R)
    .values({
      establishmentId,
      organizationId,
      platform: "google",
      recordedOn: todayParis(now),
      rating,
      reviewCount: r.total,
      origin: "google",
    })
    .onConflictDoUpdate({
      target: [R.establishmentId, R.platform, R.recordedOn],
      set: { rating, reviewCount: r.total, origin: "google" },
    });
}

/** Scans comptés au plus par connexion (adresse IP) sur la fenêtre : le compteur ne se gonfle pas en rechargeant. */
export const QR_SCAN_IP_LIMIT = 3;
export const QR_SCAN_WINDOW_MINUTES = 60;

/**
 * Scan du QR code « équilibré » (page publique, sans session) : la plateforme qui manque le plus d'avis à cet instant.
 * Mode « google » (s'il a son lien) ou aucune autre plateforme : Google. null = jeton inconnu ou aucun lien d'avis.
 */
export async function resolveReviewQr(
  token: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  ip: string | null = null,
): Promise<{ url: string; platform: PlatformCode } | null> {
  if (!TOKEN_RE.test(token)) return null;
  const [s] = await dbx
    .select({ est: S.establishmentId, org: S.organizationId, mode: S.qrMode })
    .from(S)
    .where(eq(S.qrToken, token))
    .limit(1);
  if (!s) return null;
  const today = todayParis(now);
  const { rows } = await loadAll(s.org, s.est, today, dbx);
  const google = rows.find((r) => r.code === "google" && r.reviewUrl);
  // QR déjà imprimé : « toujours Google » sans lien Google mène à un autre site plutôt qu'à « plus actif ».
  const pick = s.mode === "google" && google ? null : pickQrPlatform(candidates(rows));
  const dest = pick
    ? { url: pick.reviewUrl!, platform: pick.code }
    : google
      ? { url: google.reviewUrl!, platform: "google" as const }
      : null;
  if (!dest) return null;
  // Compter le scan ne doit jamais empêcher le client d'arriver sur la page d'avis (C04-181).
  await countScan(s, dest.platform, today, now, ip, dbx).catch(logged("scan du QR code d'avis", undefined));
  return dest;
}

async function countScan(
  s: { est: string; org: string },
  platform: PlatformCode,
  today: string,
  now: Date,
  ip: string | null,
  dbx: DB,
): Promise<void> {
  // Audit Marketing MK-27 (v0.583) : une même connexion ne compte qu'un nombre limité de scans (le renvoi a toujours lieu).
  if (ip) {
    const t = schema.authThrottle;
    const [n] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(t)
      .where(
        and(
          eq(t.ip, ip),
          eq(t.kind, "qr_avis"),
          gte(t.createdAt, new Date(now.getTime() - QR_SCAN_WINDOW_MINUTES * 60_000)),
        ),
      );
    if ((n?.n ?? 0) >= QR_SCAN_IP_LIMIT) return;
    await dbx.insert(t).values({ ip, kind: "qr_avis" });
  }
  await dbx
    .insert(SCANS)
    .values({ establishmentId: s.est, organizationId: s.org, day: today, platform, scans: 1 })
    .onConflictDoUpdate({
      target: [SCANS.establishmentId, SCANS.day, SCANS.platform],
      set: { scans: sql`${SCANS.scans} + 1` },
    });
}
