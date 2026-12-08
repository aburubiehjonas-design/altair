/**
 * Affichage (module Marketing, v0.266) : affiches à imprimer par établissement.
 * Droits : `marketing.view` (voir, télécharger le PDF), `marketing.manage` (créer, modifier, dupliquer, supprimer).
 * Rien n'est envoyé ni publié : le PDF est fabriqué à la demande et téléchargé par l'utilisateur.
 */
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  initialPoster, isPosterFormat, parseFields, parseStyle, posterTemplate,
  type Bleed, type Orientation, type PosterFields, type PosterFormat, type PosterStyle,
} from "@/lib/affichage/rules";
import { posterPdf, type PdfPhoto } from "@/lib/affichage/pdf";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { getBrand } from "./studio";
import { markMediaUsedUnchecked } from "./media";

export class PosterError extends Error {}
const P = schema.marketingPosters;
const M = schema.mediaAssets;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

const cols = {
  id: P.id, establishmentId: P.establishmentId, template: P.template, title: P.title, fields: P.fields, style: P.style, photoMediaId: P.photoMediaId,
  format: P.format, orientation: P.orientation, eventDate: P.eventDate, createdAt: P.createdAt, updatedAt: P.updatedAt,
};

export type PosterRow = {
  id: string; establishmentId: string; template: string; title: string; fields: PosterFields; style: PosterStyle; photoMediaId: string | null;
  format: PosterFormat; orientation: Orientation; eventDate: string | null; createdAt: Date; updatedAt: Date;
};

function hydrate(r: { [K in keyof typeof cols]: unknown }): PosterRow {
  const t = posterTemplate(String(r.template));
  const fallback = t ? initialPoster(t) : null;
  let style: PosterStyle;
  try { style = parseStyle(r.style); } catch { style = fallback!.style; }
  return {
    id: String(r.id), establishmentId: String(r.establishmentId), template: String(r.template), title: String(r.title),
    fields: parseFields(r.fields), style, photoMediaId: (r.photoMediaId as string | null) ?? null,
    format: isPosterFormat(r.format) ? r.format : "a4", orientation: r.orientation === "paysage" ? "paysage" : "portrait",
    eventDate: (r.eventDate as string | null) ?? null, createdAt: r.createdAt as Date, updatedAt: r.updatedAt as Date,
  };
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
export async function createPoster(ctx: AccessContext, input: { establishmentId: string; template: string; date?: string | null; time?: string | null; format?: string | null }, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const t = posterTemplate(input.template);
  if (!t) throw new PosterError("Modèle d'affiche inconnu.");
  const date = input.date?.trim() || null, time = input.time?.trim() || null;
  if (date && !isDate(date)) throw new PosterError("Date invalide.");
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new PosterError("Heure invalide (ex. 21:00).");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  const brand = await getBrand(ctx, e.id, dbx);
  const footer = [brand.name, brand.contact].filter(Boolean).join(" · ");
  const { fields, style } = initialPoster(t, { date, time, footer });
  const format = input.format && isPosterFormat(input.format) ? input.format : "a4";
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(P).values({
      organizationId: ctx.organizationId, establishmentId: e.id, template: t.code, title: titleOf(fields, t.code), fields, style: style as unknown as Record<string, unknown>,
      format, orientation: "portrait", eventDate: date, createdBy: ctx.userId, updatedBy: ctx.userId,
    }).returning({ id: P.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "poster.create", entityType: "marketing_poster", entityId: r!.id, after: { template: t.code, date, format } });
    return r!.id;
  });
}

export type PosterInput = { fields: unknown; style: unknown; photoMediaId?: string | null; format: string; orientation: string; eventDate?: string | null };

/** Enregistre textes, couleurs, tailles, photo et format. La photo doit venir de la médiathèque accessible. */
export async function savePoster(ctx: AccessContext, id: string, input: PosterInput, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await getPoster(ctx, id, dbx);
  let fields: PosterFields, style: PosterStyle;
  try { fields = parseFields(input.fields); style = parseStyle(input.style); } catch (e) {
    throw new PosterError((e as { issues?: { message: string }[] }).issues?.[0]?.message ?? "Saisie invalide.");
  }
  if (!isPosterFormat(input.format)) throw new PosterError("Format invalide.");
  if (input.orientation !== "portrait" && input.orientation !== "paysage") throw new PosterError("Orientation invalide.");
  // Absente : date gardée ; chaîne vide : date retirée.
  const eventDate = input.eventDate === undefined ? before.eventDate : input.eventDate?.trim() || null;
  if (eventDate && !isDate(eventDate)) throw new PosterError("Date invalide.");
  const photoMediaId = input.photoMediaId?.trim() || null;
  if (photoMediaId) await requirePhoto(ctx, before.establishmentId, photoMediaId, dbx);
  const title = titleOf(fields, before.template);
  await dbx.transaction(async (tx) => {
    await tx.update(P).set({ fields, style: style as unknown as Record<string, unknown>, photoMediaId, format: input.format, orientation: input.orientation, eventDate, title, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(P.id, before.id), eq(P.organizationId, ctx.organizationId)));
    if (photoMediaId && photoMediaId !== before.photoMediaId) await markMediaUsedUnchecked(tx, ctx, photoMediaId);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "poster.update", entityType: "marketing_poster", entityId: before.id,
      before: { title: before.title, format: before.format, photo: before.photoMediaId }, after: { title, format: input.format, orientation: input.orientation, photo: photoMediaId } });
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
      style: src.style as unknown as Record<string, unknown>, photoMediaId: src.photoMediaId, format: src.format, orientation: src.orientation, createdBy: ctx.userId, updatedBy: ctx.userId,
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
  if (!m) return null;
  const bytes = new Uint8Array(m.data);
  if (m.mime === "image/jpeg") return { bytes, kind: "jpg" };
  if (m.mime === "image/png") return { bytes, kind: "png" };
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const img = await loadImage(Buffer.from(bytes));
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  return { bytes: new Uint8Array(await c.encode("jpeg", 92)), kind: "jpg" };
}

export type PosterExport = { format: PosterFormat; orientation: Orientation; bleed: Bleed; marks: boolean; sheet: boolean };

/** PDF de l'affiche enregistrée, au format demandé (téléchargement ; rien n'est envoyé). */
export async function exportPosterPdf(ctx: AccessContext, id: string, o: PosterExport, dbx: DB = defaultDb): Promise<{ bytes: Uint8Array; poster: PosterRow }> {
  const p = await getPoster(ctx, id, dbx);
  const photo = await pdfPhoto(ctx, p.photoMediaId, dbx);
  const bytes = await posterPdf(p.fields, p.style, photo, { ...o, title: p.title });
  return { bytes, poster: p };
}
