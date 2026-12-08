/**
 * Fonds d'affiche partagés (v0.270) : Admin ALTAIR dépose des fonds (plusieurs par événement, par exemple 10 pour la
 * Saint-Valentin) et choisit qui les reçoit : tous les restaurants, certains types de restaurant (gastronomique,
 * brasserie, fast-food…) ou certains établissements. Le restaurant choisit un fond pour son affiche et y pose ses textes.
 *
 * - Gestion : super-administrateur ALTAIR seulement (droit relu en base à chaque appel), journal d'audit sans organisation.
 * - Lecture côté restaurant : uniquement les fonds destinés à un établissement de son périmètre (`marketing.view`).
 * - Le type de restaurant de chaque établissement est réglé par le super-administrateur (fiche client).
 */
import { createHash } from "node:crypto";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { withoutTenant } from "@/lib/db/tenant";
import { RESTAURANT_STYLES, isPosterTemplate, isRestaurantStyle, posterTemplate, type RestaurantStyle } from "@/lib/affichage/rules";
import { writeAudit } from "./audit";
import { sniffMime } from "./employee-space";
import { PlatformActionError, assertPlatformAdmin } from "./platform";
import { requireEstablishment } from "./scope";

export class BackgroundError extends Error {}
const BG = schema.posterBackgrounds;
const E = schema.establishments;
export const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024;
export const AUDIENCES = { tous: "Tous les restaurants", types: "Certains types de restaurant", restaurants: "Certains restaurants" } as const;
export type Audience = keyof typeof AUDIENCES;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
type Meta = { ip: string | null };

/** « tous » = fond proposé pour tous les événements. */
export const themeLabel = (theme: string) => (theme === "tous" ? "Tous les événements" : posterTemplate(theme)?.label ?? theme);

export type BackgroundTarget = { audience: Audience; styles: RestaurantStyle[]; establishmentIds: string[] };
function parseTarget(input: { audience: string; styles?: readonly string[]; establishmentIds?: readonly string[] }): BackgroundTarget {
  if (!(input.audience in AUDIENCES)) throw new PlatformActionError("Destinataires invalides.");
  const audience = input.audience as Audience;
  const styles = [...new Set((input.styles ?? []).filter(isRestaurantStyle))];
  const establishmentIds = [...new Set((input.establishmentIds ?? []).filter(isUuid))].slice(0, 500);
  if (audience === "types" && !styles.length) throw new PlatformActionError("Choisissez au moins un type de restaurant.");
  if (audience === "restaurants" && !establishmentIds.length) throw new PlatformActionError("Choisissez au moins un restaurant.");
  return { audience, styles: audience === "types" ? styles : [], establishmentIds: audience === "restaurants" ? establishmentIds : [] };
}
function parseTheme(theme: string) {
  if (theme !== "tous" && !isPosterTemplate(theme)) throw new PlatformActionError("Événement inconnu.");
  return theme;
}

/** Dimensions et vignette (480 px, JPEG) d'une image déposée. */
async function imageInfo(bytes: Uint8Array) {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const img = await loadImage(Buffer.from(bytes));
  const k = Math.min(1, 480 / Math.max(img.width, img.height));
  const c = createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { width: img.width, height: img.height, thumb: Buffer.from(await c.encode("jpeg", 80)) };
}

/* ──────────────── Admin ALTAIR ──────────────── */

async function addBackgroundUnscoped(adminUserId: string, input: { bytes: Uint8Array; title?: string | null; theme: string } & Parameters<typeof parseTarget>[0], meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const theme = parseTheme(input.theme);
  const target = parseTarget(input);
  if (!input.bytes.length) throw new PlatformActionError("Choisissez une image.");
  if (input.bytes.length > MAX_BACKGROUND_BYTES) throw new PlatformActionError("Image trop lourde : 5 Mo au maximum.");
  const mime = sniffMime(input.bytes);
  if (!mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new PlatformActionError("Le fond doit être une image JPEG, PNG ou WebP.");
  let info: Awaited<ReturnType<typeof imageInfo>>;
  try { info = await imageInfo(input.bytes); } catch { throw new PlatformActionError("Image illisible."); }
  const title = (input.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || themeLabel(theme);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(BG).values({
      theme, title, mime, data: Buffer.from(input.bytes), thumb: info.thumb, size: input.bytes.length, width: info.width, height: info.height, sha256,
      ...target, createdBy: adminUserId, updatedBy: adminUserId,
    }).returning({ id: BG.id });
    await writeAudit(tx, { organizationId: null, userId: adminUserId, action: "platform.poster_background_add", entityType: "poster_background", entityId: r!.id, after: { theme, title, ...target }, ip: meta.ip });
    return { id: r!.id, width: info.width, height: info.height };
  });
}

async function updateBackgroundUnscoped(adminUserId: string, input: { id: string; title: string; theme: string } & Parameters<typeof parseTarget>[0], meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const theme = parseTheme(input.theme);
  const target = parseTarget(input);
  const before = await loadForAdmin(input.id, dbx);
  const title = input.title.replace(/\s+/g, " ").trim().slice(0, 120) || before.title;
  await dbx.transaction(async (tx) => {
    await tx.update(BG).set({ theme, title, ...target, updatedBy: adminUserId, updatedAt: new Date() }).where(eq(BG.id, before.id));
    await writeAudit(tx, { organizationId: null, userId: adminUserId, action: "platform.poster_background_update", entityType: "poster_background", entityId: before.id,
      before: { theme: before.theme, title: before.title, audience: before.audience, styles: before.styles, establishmentIds: before.establishmentIds }, after: { theme, title, ...target }, ip: meta.ip });
  });
}

/** Retire un fond : il n'est plus proposé ; les affiches qui l'utilisent le gardent. */
async function archiveBackgroundUnscoped(adminUserId: string, id: string, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const before = await loadForAdmin(id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(BG).set({ archivedAt: new Date(), updatedBy: adminUserId }).where(eq(BG.id, before.id));
    await writeAudit(tx, { organizationId: null, userId: adminUserId, action: "platform.poster_background_archive", entityType: "poster_background", entityId: before.id, before: { title: before.title }, ip: meta.ip });
  });
}

async function loadForAdmin(id: string, dbx: DB) {
  if (!isUuid(id)) throw new PlatformActionError("Fond introuvable.");
  const [r] = await dbx.select({ id: BG.id, theme: BG.theme, title: BG.title, audience: BG.audience, styles: BG.styles, establishmentIds: BG.establishmentIds })
    .from(BG).where(and(eq(BG.id, id), isNull(BG.archivedAt)));
  if (!r) throw new PlatformActionError("Fond introuvable.");
  return r;
}

/** Bibliothèque de l'admin : fonds rangés par événement, et les établissements (avec leur type) pour choisir les destinataires. */
async function listBackgroundsAdminUnscoped(adminUserId: string, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  const items = await dbx.select({ id: BG.id, theme: BG.theme, title: BG.title, width: BG.width, height: BG.height, audience: BG.audience, styles: BG.styles, establishmentIds: BG.establishmentIds, createdAt: BG.createdAt })
    .from(BG).where(isNull(BG.archivedAt)).orderBy(BG.theme, desc(BG.createdAt)).limit(2000);
  const establishments = await dbx.select({ id: E.id, name: E.name, city: E.city, style: E.restaurantStyle, organization: schema.organizations.name, isDemo: schema.organizations.isDemo })
    .from(E).innerJoin(schema.organizations, eq(schema.organizations.id, E.organizationId))
    .where(isNull(schema.organizations.deletedAt)).orderBy(schema.organizations.name, E.name).limit(2000);
  return { items, establishments: establishments.filter((e) => !e.isDemo) };
}

/** Type de restaurant d'un établissement client (vide = non précisé : reçoit les fonds « tous » et ceux qui le visent nommément). */
async function setEstablishmentStyleUnscoped(adminUserId: string, input: { establishmentId: string; style: string }, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(input.establishmentId)) throw new PlatformActionError("Établissement introuvable.");
  const style = input.style ? input.style : null;
  if (style && !isRestaurantStyle(style)) throw new PlatformActionError("Type de restaurant inconnu.");
  const [e] = await dbx.select({ id: E.id, org: E.organizationId, style: E.restaurantStyle }).from(E).where(eq(E.id, input.establishmentId));
  if (!e) throw new PlatformActionError("Établissement introuvable.");
  if (e.style === style) return;
  await dbx.transaction(async (tx) => {
    await tx.update(E).set({ restaurantStyle: style }).where(eq(E.id, e.id));
    await writeAudit(tx, { organizationId: e.org, userId: adminUserId, action: "platform.establishment_style", entityType: "establishment", entityId: e.id, before: { style: e.style }, after: { style }, ip: meta.ip });
  });
}

/** Image d'un fond pour l'admin (vignette ou image entière). */
async function readBackgroundAdminUnscoped(adminUserId: string, id: string, thumb: boolean, dbx: DB = defaultDb) {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isUuid(id)) throw new PlatformActionError("Fond introuvable.");
  const [r] = await dbx.select({ data: thumb ? BG.thumb : BG.data, mime: BG.mime }).from(BG).where(eq(BG.id, id));
  if (!r) throw new PlatformActionError("Fond introuvable.");
  return { data: r.data, mime: thumb ? "image/jpeg" : r.mime };
}

/** Sans isolation (ADR-180) : bibliothèque de la plateforme et établissements de toutes les organisations. */
export const addBackground = (...a: Parameters<typeof addBackgroundUnscoped>) => withoutTenant(() => addBackgroundUnscoped(...a));
export const updateBackground = (...a: Parameters<typeof updateBackgroundUnscoped>) => withoutTenant(() => updateBackgroundUnscoped(...a));
export const archiveBackground = (...a: Parameters<typeof archiveBackgroundUnscoped>) => withoutTenant(() => archiveBackgroundUnscoped(...a));
export const listBackgroundsAdmin = (...a: Parameters<typeof listBackgroundsAdminUnscoped>) => withoutTenant(() => listBackgroundsAdminUnscoped(...a));
export const setEstablishmentStyle = (...a: Parameters<typeof setEstablishmentStyleUnscoped>) => withoutTenant(() => setEstablishmentStyleUnscoped(...a));
export const readBackgroundAdmin = (...a: Parameters<typeof readBackgroundAdminUnscoped>) => withoutTenant(() => readBackgroundAdminUnscoped(...a));

/* ──────────────── Restaurants ──────────────── */

/** Condition « fond destiné à cet établissement ». */
const visibleTo = (e: { id: string; restaurantStyle: string | null }) => or(
  eq(BG.audience, "tous"),
  and(eq(BG.audience, "restaurants"), sql`${e.id}::uuid = ANY(${BG.establishmentIds})`),
  e.restaurantStyle ? and(eq(BG.audience, "types"), sql`${e.restaurantStyle} = ANY(${BG.styles})`) : undefined,
);

export type BackgroundChoice = { id: string; theme: string; title: string; width: number; height: number; url: string; thumbUrl: string };

/** Fonds proposés à un établissement (tous les événements ; l'éditeur filtre selon le modèle de l'affiche). */
export async function backgroundsFor(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<BackgroundChoice[]> {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx.select({ id: BG.id, theme: BG.theme, title: BG.title, width: BG.width, height: BG.height }).from(BG)
    .where(and(isNull(BG.archivedAt), visibleTo(e))).orderBy(desc(BG.createdAt)).limit(500);
  return rows.map((r) => ({ ...r, url: `/affichage/fond/${r.id}?e=${e.id}`, thumbUrl: `/affichage/fond/${r.id}?e=${e.id}&mini=1` }));
}

/** Le fond est-il proposé à cet établissement ? (`archived` : un fond retiré reste lisible pour une affiche qui l'utilise déjà.) */
export async function requireBackground(ctx: AccessContext, establishmentId: string, id: string, opts: { allowArchived?: boolean } = {}, dbx: DB = defaultDb) {
  if (!isUuid(id)) throw new BackgroundError("Fond d'affiche introuvable.");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx.select({ id: BG.id }).from(BG).where(and(eq(BG.id, id), visibleTo(e), opts.allowArchived ? undefined : isNull(BG.archivedAt)));
  if (!r) throw new BackgroundError("Fond d'affiche introuvable pour cet établissement.");
  return r;
}

/** Image d'un fond pour un restaurant : servie seulement si elle est destinée à l'établissement (ou déjà posée sur une de ses affiches). */
export async function readBackground(ctx: AccessContext, establishmentId: string, id: string, thumb: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(id)) throw new BackgroundError("Fond d'affiche introuvable.");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [used] = await dbx.select({ id: schema.marketingPosters.id }).from(schema.marketingPosters)
    .where(and(eq(schema.marketingPosters.organizationId, ctx.organizationId), eq(schema.marketingPosters.establishmentId, e.id), eq(schema.marketingPosters.backgroundId, id))).limit(1);
  if (!used) await requireBackground(ctx, e.id, id, {}, dbx);
  const [r] = await dbx.select({ data: thumb ? BG.thumb : BG.data, mime: BG.mime }).from(BG).where(eq(BG.id, id));
  if (!r) throw new BackgroundError("Fond d'affiche introuvable.");
  return { data: r.data, mime: thumb ? "image/jpeg" : r.mime };
}

/** Octets du fond pour le PDF (appelant : l'affiche, déjà contrôlée). */
export async function backgroundBytesUnchecked(id: string, dbx: DB = defaultDb) {
  const [r] = await dbx.select({ data: BG.data, mime: BG.mime }).from(BG).where(eq(BG.id, id));
  return r ?? null;
}

export const STYLE_OPTIONS = Object.entries(RESTAURANT_STYLES).map(([value, label]) => ({ value, label }));

