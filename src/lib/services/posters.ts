/**
 * Affichage (module Marketing, v0.266) : affiches à imprimer par établissement.
 * Droits : `marketing.view` (voir, télécharger le PDF), `marketing.manage` (créer, modifier, dupliquer, supprimer).
 * Rien n'est envoyé ni publié : le PDF est fabriqué à la demande et téléchargé par l'utilisateur.
 */
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  initialPoster, isPosterFormat, isPosterTemplate, socialByCode, parseCustomSize, parseFields, parseStyle, posterTemplate, sheetLayout,
  type Bleed, type CustomSize, type Orientation, type PosterFields, type PosterFormat, type PosterLinks, type PosterStyle,
} from "@/lib/affichage/rules";
import { applyPrompt, readPrompt } from "@/lib/affichage/prompt";
import { posterPdf, type PdfPhoto } from "@/lib/affichage/pdf";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { getBrand } from "./studio";
import { withBrand } from "@/lib/charte/rules";
import { BackgroundError, backgroundBytesUnchecked, requireBackground } from "./poster-backgrounds";
import { markMediaUsedUnchecked } from "./media";
import { establishmentConnection, googleReviewUri } from "./google-connection";

export class PosterError extends Error {}
const P = schema.marketingPosters;
const M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

const cols = {
  id: P.id, establishmentId: P.establishmentId, template: P.template, title: P.title, fields: P.fields, style: P.style, photoMediaId: P.photoMediaId, backgroundId: P.backgroundId,
  format: P.format, orientation: P.orientation, customSize: P.customSize, prompt: P.prompt, eventDate: P.eventDate, createdAt: P.createdAt, updatedAt: P.updatedAt,
};

export type PosterRow = {
  id: string; establishmentId: string; template: string; title: string; fields: PosterFields; style: PosterStyle; photoMediaId: string | null; backgroundId: string | null;
  format: PosterFormat; orientation: Orientation; customSize: CustomSize | null; prompt: string; eventDate: string | null; createdAt: Date; updatedAt: Date;
};

function hydrate(r: { [K in keyof typeof cols]: unknown }): PosterRow {
  const t = posterTemplate(String(r.template));
  const fallback = t ? initialPoster(t) : null;
  let style: PosterStyle;
  try { style = parseStyle(r.style); } catch { style = fallback!.style; }
  return {
    id: String(r.id), establishmentId: String(r.establishmentId), template: String(r.template), title: String(r.title),
    fields: parseFields(r.fields), style, photoMediaId: (r.photoMediaId as string | null) ?? null, backgroundId: (r.backgroundId as string | null) ?? null,
    ...sizeOf(r.format, r.customSize), orientation: r.orientation === "paysage" ? "paysage" : "portrait", prompt: String(r.prompt ?? ""),
    eventDate: (r.eventDate as string | null) ?? null, createdAt: r.createdAt as Date, updatedAt: r.updatedAt as Date,
  };
}

function sizeOf(format: unknown, custom: unknown): { format: PosterFormat; customSize: CustomSize | null } {
  let c: CustomSize | null = null;
  try { c = parseCustomSize(custom); } catch { c = null; }
  if (format === "libre") return c ? { format: "libre", customSize: c } : { format: "a4", customSize: null };
  return { format: isPosterFormat(format) ? format : "a4", customSize: c };
}

/** Titre de la liste : le titre de l'affiche, sinon le nom du modèle. */
const titleOf = (fields: PosterFields, template: string) => (fields.titre || posterTemplate(template)?.label || "Affiche").replace(/\s+/g, " ").slice(0, 120);

export async function listPosters(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx.select({ ...cols, establishmentName: schema.establishments.name }).from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, establishmentIds), isNull(P.archivedAt)))
    .orderBy(sql`${P.eventDate} DESC NULLS LAST`, desc(P.updatedAt)).limit(300);
  return rows.map((r) => ({ ...hydrate(r), establishmentName: r.establishmentName }));
}

export async function getPoster(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<PosterRow> {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(id)) throw new PosterError("Affiche introuvable.");
  const [r] = await dbx.select(cols).from(P).where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId), isNull(P.archivedAt)));
  if (!r) throw new PosterError("Affiche introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return hydrate(r);
}

/**
 * Nouvelle affiche depuis un modèle. Avec une date (et une heure), le haut de l'affiche est rempli (« Jeudi 10 décembre · 21 h ») :
 * « j'ai un match dans 2 jours » donne l'affiche en un geste. Le bas reprend le nom et l'adresse de la charte du Studio.
 */
export async function createPoster(ctx: AccessContext, input: { establishmentId: string; template: string; date?: string | null; time?: string | null; format?: string | null; prompt?: string | null; today?: string; backgroundId?: string | null }, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const prompt = input.prompt?.trim().slice(0, PROMPT_MAX) || null;
  const reading = prompt ? readPrompt(prompt, input.today ?? new Date().toISOString().slice(0, 10)) : null;
  const t = posterTemplate(reading?.template ?? input.template) ?? (prompt ? posterTemplate("evenement") : null);
  if (!t) throw new PosterError("Modèle d'affiche inconnu.");
  const date = input.date?.trim() || null, time = input.time?.trim() || null;
  if (date && !isDate(date)) throw new PosterError("Date invalide.");
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new PosterError("Heure invalide (ex. 21:00).");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  // v0.313 : modèle choisi avec un fond d'affiche (vignette de la catégorie) : l'affiche part avec ce fond.
  let backgroundId: string | null = null;
  if (input.backgroundId?.trim()) {
    try { backgroundId = (await requireBackground(ctx, e.id, input.backgroundId.trim(), {}, dbx)).id; } catch (err) { if (err instanceof BackgroundError) throw new PosterError(err.message); throw err; }
  }
  const brand = await getBrand(ctx, e.id, dbx);
  const footer = [brand.name, brand.contact].filter(Boolean).join(" · ");
  const start = initialPoster(t, { date, time, footer });
  // v0.405 : charte du restaurant (couleurs, polices) posée d'office dès qu'elle est enregistrée.
  if (brand.configured) start.style = withBrand(start.style, brand.kit);
  // v0.378 : logo du restaurant posé d'office s'il existe ; QR code du modèle (avis, allergènes) s'il a une adresse.
  if (await logoBytes(ctx, e.id, dbx)) start.style.logo = true;
  if (t.qr && t.qr !== "wifi" && t.qr !== "lien") {
    const url = (await posterLinksUnchecked(ctx, e.id, dbx))[t.qr];
    if (url) start.style.qr = { cible: t.qr, url };
  }
  // Format de réseau (Instagram, Facebook, Google) : taille libre en pixels.
  const social = input.format ? socialByCode(input.format) : undefined;
  const startFormat = social ? "libre" : input.format && isPosterFormat(input.format) && input.format !== "libre" ? input.format : "a4";
  const startCustom = social ? { w: social.w, h: social.h, unit: "px" as const } : null;
  // Avec une phrase : l'affiche de départ du modèle, réglée par la phrase (même lecture que dans l'éditeur).
  const doc = applyPrompt({ template: t.code, ...start, format: startFormat, orientation: "portrait", custom: startCustom, eventDate: date }, reading ?? { template: null, fields: {}, colors: {}, understood: [] });
  let fields: PosterFields, style: PosterStyle, customSize: CustomSize | null;
  try { fields = parseFields(doc.fields); style = parseStyle(doc.style); customSize = parseCustomSize(doc.custom); } catch (err) {
    throw new PosterError((err as { issues?: { message: string }[] }).issues?.[0]?.message ?? "Phrase non comprise.");
  }
  const format = doc.format === "libre" && !customSize ? "a4" : doc.format;
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(P).values({
      organizationId: ctx.organizationId, establishmentId: e.id, template: doc.template, title: titleOf(fields, doc.template), fields, style: style as unknown as Record<string, unknown>,
      format, orientation: doc.orientation, customSize: format === "libre" ? customSize : null, prompt, eventDate: doc.eventDate, backgroundId, createdBy: ctx.userId, updatedBy: ctx.userId,
    }).returning({ id: P.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "poster.create", entityType: "marketing_poster", entityId: r!.id, after: { template: doc.template, date: doc.eventDate, format, prompt: !!prompt, backgroundId } });
    return r!.id;
  });
}

export const PROMPT_MAX = 600;
export type PosterInput = {
  fields: unknown; style: unknown; photoMediaId?: string | null; format: string; orientation: string; eventDate?: string | null;
  /** Taille libre (format « libre »), phrase de description et modèle changé par la phrase (v0.269). Absents : gardés. */
  customSize?: unknown; prompt?: string | null; template?: string;
  /** Fond d'affiche de la bibliothèque ALTAIR (v0.270) ; absent : gardé, null : retiré. */
  backgroundId?: string | null;
};

/** Enregistre textes, couleurs, tailles, photo et format. La photo doit venir de la médiathèque accessible. */
export async function savePoster(ctx: AccessContext, id: string, input: PosterInput, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await getPoster(ctx, id, dbx);
  let fields: PosterFields, style: PosterStyle;
  try { fields = parseFields(input.fields); style = parseStyle(input.style); } catch (e) {
    throw new PosterError((e as { issues?: { message: string }[] }).issues?.[0]?.message ?? "Saisie invalide.");
  }
  if (!isPosterFormat(input.format)) throw new PosterError("Format invalide.");
  let customSize: CustomSize | null;
  try { customSize = input.customSize === undefined ? before.customSize : parseCustomSize(input.customSize); } catch (e) {
    throw new PosterError((e as { issues?: { message: string }[] }).issues?.[0]?.message ?? "Taille libre invalide.");
  }
  if (input.format === "libre" && !customSize) throw new PosterError("Taille libre : indiquez la largeur et la hauteur.");
  if (input.template !== undefined && !isPosterTemplate(input.template)) throw new PosterError("Modèle d'affiche inconnu.");
  const template = input.template ?? before.template;
  const prompt = input.prompt === undefined ? before.prompt || null : input.prompt?.trim().slice(0, PROMPT_MAX) || null;
  if (input.orientation !== "portrait" && input.orientation !== "paysage") throw new PosterError("Orientation invalide.");
  // Absente : date gardée ; chaîne vide : date retirée.
  const eventDate = input.eventDate === undefined ? before.eventDate : input.eventDate?.trim() || null;
  if (eventDate && !isDate(eventDate)) throw new PosterError("Date invalide.");
  const photoMediaId = input.photoMediaId?.trim() || null;
  if (photoMediaId) await requirePhoto(ctx, before.establishmentId, photoMediaId, dbx);
  const backgroundId = input.backgroundId === undefined ? before.backgroundId : input.backgroundId?.trim() || null;
  if (backgroundId && backgroundId !== before.backgroundId) {
    try { await requireBackground(ctx, before.establishmentId, backgroundId, {}, dbx); } catch (e) { if (e instanceof BackgroundError) throw new PosterError(e.message); throw e; }
  }
  const title = titleOf(fields, template);
  await dbx.transaction(async (tx) => {
    await tx.update(P).set({ template, fields, style: style as unknown as Record<string, unknown>, photoMediaId, backgroundId, format: input.format, orientation: input.orientation,
      customSize: input.format === "libre" ? customSize : null, prompt, eventDate, title, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(P.id, before.id), eq(P.organizationId, ctx.organizationId)));
    if (photoMediaId && photoMediaId !== before.photoMediaId) await markMediaUsedUnchecked(tx, ctx, photoMediaId);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "poster.update", entityType: "marketing_poster", entityId: before.id,
      before: { title: before.title, template: before.template, format: before.format, photo: before.photoMediaId, background: before.backgroundId }, after: { title, template, background: backgroundId, format: input.format, orientation: input.orientation, customSize: input.format === "libre" ? customSize : null, photo: photoMediaId } });
  });
}

async function requirePhoto(ctx: AccessContext, establishmentId: string, mediaId: string, dbx: DB) {
  if (!isUuid(mediaId)) throw new PosterError("Photo introuvable.");
  const [m] = await dbx.select({ id: M.id }).from(M).where(and(eq(M.id, mediaId), eq(M.organizationId, ctx.organizationId), isNull(M.archivedAt),
    or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId))));
  if (!m) throw new PosterError("Photo introuvable dans la médiathèque de l'établissement.");
}

/** Copie d'une affiche (par exemple la soirée match de la semaine dernière) ; la date est retirée. */
export async function duplicatePoster(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const src = await getPoster(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(P).values({
      organizationId: ctx.organizationId, establishmentId: src.establishmentId, template: src.template, title: src.title, fields: src.fields,
      style: src.style as unknown as Record<string, unknown>, photoMediaId: src.photoMediaId, backgroundId: src.backgroundId, format: src.format, orientation: src.orientation, customSize: src.customSize, prompt: src.prompt || null, createdBy: ctx.userId, updatedBy: ctx.userId,
    }).returning({ id: P.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "poster.duplicate", entityType: "marketing_poster", entityId: r!.id, after: { from: src.id } });
    return r!.id;
  });
}

/** Retire une affiche de la liste (gardée dans l'historique). */
export async function archivePoster(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await getPoster(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(P).set({ archivedAt: new Date(), updatedBy: ctx.userId }).where(and(eq(P.id, before.id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "poster.archive", entityType: "marketing_poster", entityId: before.id, before: { title: before.title } });
  });
}

/** Photos proposées pour l'affiche : médiathèque de l'établissement, les moins utilisées d'abord. */
export async function posterPhotos(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx.select({ id: M.id, title: M.title }).from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), isNull(M.archivedAt), or(isNull(M.establishmentId), eq(M.establishmentId, establishmentId))))
    .orderBy(sql`${M.lastUsedAt} ASC NULLS FIRST`, desc(M.createdAt)).limit(120);
  return rows.map((r) => ({ id: r.id, title: r.title, url: `/media/${r.id}` }));
}

/** Photo prête pour le PDF : JPEG et PNG tels quels, les autres formats (WebP) convertis en JPEG. */
async function pdfPhoto(ctx: AccessContext, mediaId: string | null, dbx: DB): Promise<PdfPhoto> {
  if (!mediaId) return null;
  const [m] = await dbx.select({ data: M.data, mime: M.mime }).from(M).where(and(eq(M.id, mediaId), eq(M.organizationId, ctx.organizationId)));
  return toPdfImage(m ?? null);
}

async function toPdfImage(m: { data: Buffer; mime: string } | null, convert: "jpg" | "png" = "jpg"): Promise<PdfPhoto> {
  if (!m) return null;
  const bytes = new Uint8Array(m.data);
  if (m.mime === "image/jpeg") return { bytes, kind: "jpg" };
  if (m.mime === "image/png") return { bytes, kind: "png" };
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const img = await loadImage(Buffer.from(bytes));
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  // WebP : JPEG pour les photos, PNG pour le logo (garde la transparence).
  return convert === "png" ? { bytes: new Uint8Array(await c.encode("png")), kind: "png" } : { bytes: new Uint8Array(await c.encode("jpeg", 92)), kind: "jpg" };
}

/** `format` « libre » : la taille libre enregistrée sur l'affiche. */
export type PosterExport = { format: PosterFormat; orientation: Orientation; bleed: Bleed; marks: boolean; sheet: boolean };

/** PDF de l'affiche enregistrée, au format demandé (téléchargement ; rien n'est envoyé). */
export async function exportPosterPdf(ctx: AccessContext, id: string, o: PosterExport, dbx: DB = defaultDb): Promise<{ bytes: Uint8Array; poster: PosterRow; sheet: boolean }> {
  const p = await getPoster(ctx, id, dbx);
  const photo = await pdfPhoto(ctx, p.photoMediaId, dbx);
  const background = p.backgroundId ? await toPdfImage(await backgroundBytesUnchecked(p.backgroundId, dbx)) : null;
  if (o.format === "libre" && !p.customSize) throw new PosterError("Taille libre non enregistrée.");
  const custom = o.format === "libre" ? p.customSize : null;
  const sheet = o.sheet && !!sheetLayout(o.format, o.orientation, custom);
  const logo = p.style.logo ? await toPdfImage(await logoBytes(ctx, p.establishmentId, dbx), "png") : null;
  const bytes = await posterPdf(p.fields, p.style, photo, { ...o, sheet, custom, background, logo, title: p.title });
  return { bytes, poster: p, sheet };
}

/* ──────────────── QR code et logo (v0.378) ──────────────── */

/** Logo de l'affiche : celui de la charte (v0.405 : la charte d'abord), sinon celui de la carte d'avis. */
async function logoBytes(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<{ data: Buffer; mime: string } | null> {
  const S = schema.reputationSettings, B = schema.studioBrands;
  const [b] = await dbx.select({ data: B.logo, mime: B.logoMime }).from(B).where(and(eq(B.establishmentId, establishmentId), eq(B.organizationId, ctx.organizationId)));
  if (b?.data && b.mime) return { data: b.data, mime: b.mime };
  const [r] = await dbx.select({ data: S.cardLogo, mime: S.cardLogoMime }).from(S).where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
  return r?.data && r.mime ? { data: r.data, mime: r.mime } : null;
}

/** Logo du restaurant pour l'aperçu de l'affiche (null : aucun logo enregistré). */
export async function posterLogo(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(establishmentId)) return null;
  await requireEstablishment(ctx, establishmentId, dbx);
  return logoBytes(ctx, establishmentId, dbx);
}

async function posterLinksUnchecked(ctx: AccessContext, establishmentId: string, dbx: DB, origin?: string): Promise<PosterLinks> {
  const S = schema.reputationSettings, SEO = schema.seoProfiles, A = schema.allergenPages;
  const [rs] = await dbx.select({ reviewUrl: S.reviewUrl }).from(S).where(and(eq(S.establishmentId, establishmentId), eq(S.organizationId, ctx.organizationId)));
  const [seo] = await dbx.select({ website: SEO.website, links: SEO.links }).from(SEO).where(and(eq(SEO.establishmentId, establishmentId), eq(SEO.organizationId, ctx.organizationId)));
  const [al] = await dbx.select({ token: A.token, enabled: A.enabled }).from(A).where(and(eq(A.establishmentId, establishmentId), eq(A.organizationId, ctx.organizationId)));
  const web = (v: string | null | undefined) => (v && /^https?:\/\/\S+$/i.test(v.trim()) ? v.trim() : undefined);
  const insta = seo?.links?.instagram?.match(/instagram\.com\/([A-Za-z0-9._]+)/)?.[1];
  const avis = googleReviewUri(await establishmentConnection(ctx.organizationId, establishmentId, dbx)) ?? rs?.reviewUrl ?? null;
  const base = origin ?? process.env.APP_URL?.trim().replace(/\/$/, "") ?? (process.env.ALTAIR_DOMAIN?.trim() ? `https://${process.env.ALTAIR_DOMAIN.trim()}` : "");
  return Object.fromEntries(Object.entries({
    avis: web(avis), site: web(seo?.website), instagram: insta ? `https://www.instagram.com/${insta}/` : undefined,
    allergenes: al?.enabled && base ? `${base}/allergenes/${al.token}` : undefined,
  }).filter(([, v]) => v)) as PosterLinks;
}

/** Adresses connues de l'établissement, proposées pour le QR code : avis Google, page allergènes, Instagram, site. */
export async function posterLinks(ctx: AccessContext, establishmentId: string, origin?: string, dbx: DB = defaultDb): Promise<PosterLinks> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return posterLinksUnchecked(ctx, establishmentId, dbx, origin);
}
