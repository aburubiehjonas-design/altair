/**
 * Ma carte (module Marketing, v0.274) : chaque établissement dépose sa carte en PDF, puis la modifie dans ALTAIR.
 * Une carte déposée (source) garde le PDF d'origine, l'image de chaque page et les textes lus ; chaque version
 * (« Carte d'hiver », « Carte d'été ») garde seulement les textes modifiés. Le PDF exporté repart de l'original.
 * Droits : `marketing.view` (voir, télécharger), `marketing.manage` (déposer, modifier, dupliquer, retirer). Rien n'est envoyé.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  MAX_CARD_BYTES, SEASONS, frMegabytes, cardEditsSchema, cleanEdits, isSeason, parseItems,
  type CardEdits, type CardItem, type Season,
} from "@/lib/carte/rules";
import { CardReadError, readCardFontRefs, readCardPdf } from "@/lib/carte/pdf-read";
import { extractPdfFonts, familyKey, findFont, type PdfFont } from "@/lib/carte/fonts";
import { cardPdf } from "@/lib/carte/pdf-write";
import { cardLayoutSchema, cleanLayout, emptyLayout, parseLayout, type CardLayout } from "@/lib/carte/layout";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class MenuCardError extends Error {}
const S = schema.menuCardSources;
const PG = schema.menuCardPages;
const C = schema.menuCards;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export type CardPageMeta = { n: number; w: number; h: number; ox: number; top: number; rotate: number; pxW: number; pxH: number };
export type MenuCardRow = {
  id: string; establishmentId: string; sourceId: string; title: string; season: Season | null; edits: CardEdits; layout: CardLayout; createdAt: Date; updatedAt: Date;
};
export type MenuCardFull = MenuCardRow & { fileName: string; pages: CardPageMeta[]; items: CardItem[] };

const cardCols = { id: C.id, establishmentId: C.establishmentId, sourceId: C.sourceId, title: C.title, season: C.season, edits: C.edits, layout: C.layout, createdAt: C.createdAt, updatedAt: C.updatedAt };
function hydrate(r: { [K in keyof typeof cardCols]: unknown }): MenuCardRow {
  const p = cardEditsSchema.safeParse(r.edits);
  return {
    id: String(r.id), establishmentId: String(r.establishmentId), sourceId: String(r.sourceId), title: String(r.title),
    season: isSeason(r.season) ? r.season : null, edits: p.success ? p.data : {}, layout: parseLayout(r.layout), createdAt: r.createdAt as Date, updatedAt: r.updatedAt as Date,
  };
}

function parsePages(v: unknown): CardPageMeta[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((p) => {
    const o = p as Record<string, unknown>;
    const nums = ["n", "w", "h", "ox", "top", "rotate", "pxW", "pxH"].map((k) => Number(o?.[k]));
    if (nums.some((x) => !Number.isFinite(x))) return [];
    const [n, w, h, ox, top, rotate, pxW, pxH] = nums as [number, number, number, number, number, number, number, number];
    return [{ n, w, h, ox, top, rotate, pxW, pxH }];
  });
}

const cleanTitle = (t: string | null | undefined, fallback: string) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || fallback;

/**
 * Dépôt d'une carte PDF : lecture page par page (image + textes), puis première version « Ma carte ».
 * Un PDF scanné (sans texte) est refusé avec une explication : la lecture des cartes scannées viendra plus tard.
 */
/** Contrôles et lecture d'un PDF de carte (dépôt, ou retour de Canva). */
async function readCard(bytes: Uint8Array) {
  if (!bytes.length) throw new MenuCardError("Choisissez le PDF de votre carte.");
  if (bytes.length > MAX_CARD_BYTES) throw new MenuCardError(`Le PDF fait ${frMegabytes(bytes.length)} : ${frMegabytes(MAX_CARD_BYTES)} au plus. Enregistrez-le en « taille réduite » ou « qualité impression standard ».`);
  if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") throw new MenuCardError("Ce fichier n'est pas un PDF : exportez votre carte en PDF.");
  let read;
  try { read = await readCardPdf(bytes); } catch (err) {
    if (err instanceof CardReadError) throw new MenuCardError(err.message);
    console.error("[ma-carte] lecture", err);
    throw new MenuCardError("Ce PDF n'a pas pu être lu. Réenregistrez-le depuis votre logiciel (Fichier › Exporter en PDF) et réessayez.");
  }
  if (!read.items.length) {
    throw new MenuCardError("Aucun texte trouvé dans ce PDF : c'est sans doute une carte scannée ou une image. Déposez le PDF exporté depuis votre logiciel de mise en page (Canva, Word, InDesign…).");
  }
  return read;
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
async function insertSource(tx: Tx, ctx: AccessContext, establishmentId: string, fileName: string, bytes: Uint8Array, read: Awaited<ReturnType<typeof readCard>>): Promise<string> {
  const [src] = await tx.insert(S).values({
    organizationId: ctx.organizationId, establishmentId, fileName, pdf: Buffer.from(bytes), size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
    pages: read.pages.map(({ png: _png, ...p }) => p), items: read.items as unknown as Record<string, unknown>[], createdBy: ctx.userId,
  }).returning({ id: S.id });
  for (const p of read.pages) await tx.insert(PG).values({ organizationId: ctx.organizationId, sourceId: src!.id, pageNo: p.n, png: p.png });
  return src!.id;
}

export async function uploadMenuCard(ctx: AccessContext, input: { establishmentId: string; fileName: string; bytes: Uint8Array; title?: string | null; season?: string | null }, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (input.season && !isSeason(input.season)) throw new MenuCardError("Saison inconnue.");
  const read = await readCard(input.bytes);
  const fileName = (input.fileName || "carte.pdf").replace(/[\\/]/g, "_").slice(0, 160);
  const title = cleanTitle(input.title, input.season && isSeason(input.season) ? `Carte ${SEASONS[input.season].toLowerCase()}` : "Ma carte");
  return dbx.transaction(async (tx) => {
    const sourceId = await insertSource(tx, ctx, e.id, fileName, input.bytes, read);
    const [card] = await tx.insert(C).values({
      organizationId: ctx.organizationId, establishmentId: e.id, sourceId, title, season: input.season || null, edits: {}, createdBy: ctx.userId, updatedBy: ctx.userId,
    }).returning({ id: C.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.upload", entityType: "menu_card", entityId: card!.id,
      after: { fileName, pages: read.pages.length, texts: read.items.length, size: input.bytes.length } });
    return card!.id;
  });
}

/**
 * Carte refaite ailleurs (Canva, v0.279) : la version prend ce nouveau PDF comme base (pages, textes), ses modifications
 * ALTAIR sont remises à zéro (elles sont déjà dans le PDF rapporté). L'ancien PDF reste dans l'historique des dépôts.
 */
export async function replaceMenuCardSource(ctx: AccessContext, id: string, input: { fileName: string; bytes: Uint8Array; origin: string }, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await getMenuCard(ctx, id, dbx);
  const read = await readCard(input.bytes);
  const fileName = (input.fileName || "carte.pdf").replace(/[\\/]/g, "_").slice(0, 160);
  await dbx.transaction(async (tx) => {
    const sourceId = await insertSource(tx, ctx, before.establishmentId, fileName, input.bytes, read);
    await tx.update(C).set({ sourceId, edits: {}, layout: emptyLayout(), updatedBy: ctx.userId, updatedAt: new Date() }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.replace_source", entityType: "menu_card", entityId: before.id,
      before: { sourceId: before.sourceId, edits: Object.keys(before.edits).length }, after: { sourceId, origin: input.origin, pages: read.pages.length, texts: read.items.length, size: input.bytes.length } });
  });
}

export async function listMenuCards(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx.select({ ...cardCols, establishmentName: schema.establishments.name, fileName: S.fileName }).from(C)
    .innerJoin(S, eq(S.id, C.sourceId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, C.establishmentId))
    .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.establishmentId, establishmentIds), isNull(C.archivedAt)))
    .orderBy(desc(C.updatedAt)).limit(200);
  return rows.map((r) => ({ ...hydrate(r), establishmentName: r.establishmentName, fileName: r.fileName, editCount: Object.keys(hydrate(r).edits).length }));
}

export async function getMenuCard(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<MenuCardFull> {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(id)) throw new MenuCardError("Carte introuvable.");
  const [r] = await dbx.select({ ...cardCols, fileName: S.fileName, pages: S.pages, items: S.items }).from(C)
    .innerJoin(S, eq(S.id, C.sourceId))
    .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId), isNull(C.archivedAt)));
  if (!r) throw new MenuCardError("Carte introuvable.");
  await requireEstablishment(ctx, String(r.establishmentId), dbx);
  const card = { ...hydrate(r), fileName: r.fileName, pages: parsePages(r.pages), items: parseItems(r.items) };
  return { ...card, items: await withFontRefs(ctx, card.sourceId, card.items, dbx) };
}

/**
 * v0.310 : les cartes déposées avant la v0.310 n'avaient pas retenu la police d'origine de chaque texte. À la première
 * ouverture, on la relit dans le PDF d'origine (sans rendu d'image) et on l'enregistre une fois pour toutes.
 */
const fontRefsTried = new Set<string>();
async function withFontRefs(ctx: AccessContext, sourceId: string, items: CardItem[], dbx: DB): Promise<CardItem[]> {
  if (!items.length || items.some((i) => i.font.ref) || fontRefsTried.has(sourceId)) return items;
  fontRefsTried.add(sourceId);
  try {
    const [s] = await dbx.select({ pdf: S.pdf }).from(S).where(and(eq(S.id, sourceId), eq(S.organizationId, ctx.organizationId)));
    if (!s) return items;
    const refs = await readCardFontRefs(new Uint8Array(s.pdf));
    if (!refs.size) return items;
    const next = items.map((i) => { const ref = refs.get(i.id); return ref ? { ...i, font: { ...i.font, ref } } : i; });
    await dbx.update(S).set({ items: next as unknown as Record<string, unknown>[] }).where(and(eq(S.id, sourceId), eq(S.organizationId, ctx.organizationId)));
    return next;
  } catch (err) {
    console.error("[ma-carte] lecture des polices d'origine", err);
    return items;
  }
}

/** Polices embarquées du PDF d'origine (gardées en mémoire pour quelques cartes : le PDF peut peser plusieurs Mo). */
const fontCache = new Map<string, Map<string, PdfFont>>();
async function sourceFonts(ctx: AccessContext, sourceId: string, dbx: DB): Promise<Map<string, PdfFont>> {
  const hit = fontCache.get(sourceId);
  if (hit) return hit;
  const [s] = await dbx.select({ pdf: S.pdf }).from(S).where(and(eq(S.id, sourceId), eq(S.organizationId, ctx.organizationId)));
  const fonts = s ? await extractPdfFonts(new Uint8Array(s.pdf)).catch(() => new Map<string, PdfFont>()) : new Map<string, PdfFont>();
  fontCache.set(sourceId, fonts);
  while (fontCache.size > 6) fontCache.delete(fontCache.keys().next().value!);
  return fonts;
}

/**
 * Polices d'origine pour l'aperçu de l'éditeur : pour chaque police utilisée, la liste des polices du PDF à essayer
 * dans l'ordre (elle-même, puis celles de la même famille, qui complètent souvent les caractères manquants).
 */
export async function menuCardFontStacks(ctx: AccessContext, card: MenuCardFull, dbx: DB = defaultDb): Promise<Record<string, string[]>> {
  const used = new Set([...card.items, ...card.layout.added].flatMap((i) => (i.font.ref ? [i.font.ref] : [])));
  if (!used.size) return {};
  const fonts = await sourceFonts(ctx, card.sourceId, dbx);
  const out: Record<string, string[]> = {};
  for (const ref of used) {
    const own = findFont(fonts, ref);
    const fam = own?.family ?? familyKey(ref);
    out[ref] = [...(own ? [own.ref] : []), ...[...fonts.values()].filter((f) => f !== own && f.family === fam).map((f) => f.ref)];
  }
  return out;
}

/** Fichier d'une police d'origine de la carte (aperçu fidèle dans l'éditeur). */
export async function menuCardFont(ctx: AccessContext, id: string, ref: string, dbx: DB = defaultDb): Promise<Uint8Array> {
  const card = await getMenuCard(ctx, id, dbx);
  const f = findFont(await sourceFonts(ctx, card.sourceId, dbx), ref);
  if (!f) throw new MenuCardError("Police introuvable.");
  return f.bytes;
}

/** Image d'une page de la carte d'origine (fond verrouillé de l'éditeur). */
export async function menuCardPageImage(ctx: AccessContext, id: string, pageNo: number, dbx: DB = defaultDb): Promise<Buffer> {
  const card = await getMenuCard(ctx, id, dbx);
  const [p] = await dbx.select({ png: PG.png }).from(PG)
    .where(and(eq(PG.sourceId, card.sourceId), eq(PG.organizationId, ctx.organizationId), eq(PG.pageNo, pageNo)));
  if (!p) throw new MenuCardError("Page introuvable.");
  return p.png;
}

/** Enregistre les textes modifiés, le titre et la saison. */
export async function saveMenuCard(ctx: AccessContext, id: string, input: { edits: unknown; layout?: unknown; title?: string | null; season?: string | null }, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await getMenuCard(ctx, id, dbx);
  const parsed = cardEditsSchema.safeParse(input.edits);
  if (!parsed.success) throw new MenuCardError(parsed.error.issues[0]?.message ?? "Modifications invalides.");
  let layout = before.layout;
  if (input.layout !== undefined) {
    const pl = cardLayoutSchema.safeParse(input.layout);
    if (!pl.success) throw new MenuCardError(pl.error.issues[0]?.message ?? "Mise en page invalide.");
    const maxPage = before.pages.length;
    if (pl.data.added.some((a) => a.page > maxPage)) throw new MenuCardError("Mise en page invalide : page inconnue.");
    layout = cleanLayout(before.items, pl.data);
  }
  // Les textes ajoutés gardent leur texte dans la mise en page ; les modifications ne portent que sur les textes du PDF.
  const edits = cleanEdits(before.items, parsed.data);
  const title = input.title === undefined ? before.title : cleanTitle(input.title, before.title);
  const season = input.season === undefined ? before.season : input.season || null;
  if (season && !isSeason(season)) throw new MenuCardError("Saison inconnue.");
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ edits, layout, title, season, updatedBy: ctx.userId, updatedAt: new Date() }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.update", entityType: "menu_card", entityId: before.id,
      before: { title: before.title, season: before.season, edits: Object.keys(before.edits).length, moved: Object.keys(before.layout.moves).length, added: before.layout.added.length },
      after: { title, season, edits: Object.keys(edits).length, moved: Object.keys(layout.moves).length, added: layout.added.length } });
  });
}

/** Nouvelle version de la carte (ex. la carte d'hiver copiée pour faire celle d'été), sur le même PDF d'origine. */
export async function duplicateMenuCard(ctx: AccessContext, id: string, input: { title?: string | null; season?: string | null } = {}, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const src = await getMenuCard(ctx, id, dbx);
  const raw = input.season === undefined ? src.season : input.season || null;
  if (raw && !isSeason(raw)) throw new MenuCardError("Saison inconnue.");
  const season = raw as Season | null;
  const title = cleanTitle(input.title, season && season !== src.season ? `Carte ${SEASONS[season].toLowerCase()}` : `${src.title} (copie)`);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(C).values({
      organizationId: ctx.organizationId, establishmentId: src.establishmentId, sourceId: src.sourceId, title, season, edits: src.edits, layout: src.layout, createdBy: ctx.userId, updatedBy: ctx.userId,
    }).returning({ id: C.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.duplicate", entityType: "menu_card", entityId: r!.id, after: { from: src.id, title, season } });
    return r!.id;
  });
}

/** Retire une version de la liste (gardée dans l'historique). */
export async function archiveMenuCard(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const before = await getMenuCard(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ archivedAt: new Date(), updatedBy: ctx.userId }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.archive", entityType: "menu_card", entityId: before.id, before: { title: before.title } });
  });
}

/** PDF de la version enregistrée : le PDF d'origine avec les textes modifiés réécrits (téléchargement ; rien n'est envoyé). */
export async function exportMenuCardPdf(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<{ bytes: Uint8Array; card: MenuCardFull }> {
  const card = await getMenuCard(ctx, id, dbx);
  const [s] = await dbx.select({ pdf: S.pdf }).from(S).where(and(eq(S.id, card.sourceId), eq(S.organizationId, ctx.organizationId)));
  if (!s) throw new MenuCardError("PDF d'origine introuvable.");
  const bytes = await cardPdf(new Uint8Array(s.pdf), card.pages, card.items, card.edits, card.title, card.layout);
  return { bytes, card };
}

/** Versions d'une même carte d'origine, pour passer de l'une à l'autre dans l'éditeur. */
export async function siblingCards(ctx: AccessContext, sourceId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  return dbx.select({ id: C.id, title: C.title, season: C.season }).from(C)
    .where(and(eq(C.sourceId, sourceId), eq(C.organizationId, ctx.organizationId), isNull(C.archivedAt))).orderBy(asc(C.createdAt));
}
