/**
 * Ma carte (module Marketing, v0.274) : chaque établissement dépose sa carte en PDF, puis la modifie dans ALTAIR.
 * Une carte déposée (source) garde le PDF d'origine, l'image de chaque page et les textes lus ; chaque version
 * (« Carte d'hiver », « Carte d'été ») garde seulement les textes modifiés. Le PDF exporté repart de l'original.
 * Droits : `marketing.view` (voir, télécharger), `marketing.manage` (déposer, modifier, dupliquer, retirer). Rien n'est envoyé.
 */
import { createHash, randomBytes } from "node:crypto";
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
import { renderPdfPages } from "@/lib/carte/pdf-read";
import { canSellOut, soldOutToday, toggleSoldOut } from "@/lib/carte/sold-out";
import { allItems, current } from "@/lib/carte/layout";
import { qrSheetPdf } from "@/lib/carte/qr-sheet";
import { siteUrl } from "@/lib/site/url";
import { cardLayoutSchema, cleanLayout, emptyLayout, parseLayout, type CardLayout } from "@/lib/carte/layout";
import { activeCard, parseSchedule, presetSchedule, readSchedule, type CardSchedule } from "@/lib/carte/schedule";
import { parsePriceHistory, priceDiff, pushPriceHistory, type PriceHistoryEntry } from "@/lib/carte/prices";
import { parisDay } from "@/lib/carte/sold-out";
import { scheduledMenuCard } from "./marketing-calendar";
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
  /** Carte en ligne (v0.379) : jeton de la page publique, null = pas en ligne. */
  publicToken: string | null;
  /** Plats épuisés aujourd'hui (v0.379). */
  soldOut: string[];
  /** Dates de la carte (v0.404), null = sans dates (ou selon sa saison). */
  schedule: CardSchedule | null;
  /** Derniers changements de prix (v0.404), récent d'abord. */
  priceHistory: PriceHistoryEntry[];
};
export type MenuCardFull = MenuCardRow & { fileName: string; pages: CardPageMeta[]; items: CardItem[] };

const cardCols = {
  id: C.id, establishmentId: C.establishmentId, sourceId: C.sourceId, title: C.title, season: C.season, edits: C.edits, layout: C.layout, createdAt: C.createdAt, updatedAt: C.updatedAt,
  publicToken: C.publicToken, soldOut: C.soldOut, schedule: C.schedule, priceHistory: C.priceHistory,
};
function hydrate(r: { [K in keyof typeof cardCols]: unknown }): MenuCardRow {
  const p = cardEditsSchema.safeParse(r.edits);
  return {
    id: String(r.id), establishmentId: String(r.establishmentId), sourceId: String(r.sourceId), title: String(r.title),
    season: isSeason(r.season) ? r.season : null, edits: p.success ? p.data : {}, layout: parseLayout(r.layout), createdAt: r.createdAt as Date, updatedAt: r.updatedAt as Date,
    publicToken: typeof r.publicToken === "string" ? r.publicToken : null, soldOut: soldOutToday(r.soldOut),
    schedule: parseSchedule(r.schedule), priceHistory: parsePriceHistory(r.priceHistory),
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
  return rows.map((r) => ({ ...hydrate(r), establishmentName: r.establishmentName, fileName: r.fileName, editCount: (() => { const h = hydrate(r); return Object.keys(h.edits).length + h.layout.added.length; })() }));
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
 * v0.312 : les cartes déposées avant la v0.312 n'avaient pas retenu la police d'origine de chaque texte. À la première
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
  const changes = priceDiff(before.items, { edits: before.edits, layout: before.layout }, { edits, layout });
  const priceHistory = pushPriceHistory(before.priceHistory, { at: new Date().toISOString(), by: ctx.userId, changes });
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ edits, layout, title, season, priceHistory, updatedBy: ctx.userId, updatedAt: new Date() }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.update", entityType: "menu_card", entityId: before.id,
      before: { title: before.title, season: before.season, edits: Object.keys(before.edits).length, moved: Object.keys(before.layout.moves).length, added: before.layout.added.length },
      after: { title, season, edits: Object.keys(edits).length, moved: Object.keys(layout.moves).length, added: layout.added.length, prices: changes.length } });
  });
}

/* ──────────────── Cartes de l'année (v0.404) ──────────────── */

/**
 * Dates de la carte : un raccourci (« ete », « saint-valentin »…, chaque année), des dates tapées, ou rien (« toute
 * l'année »). Enregistré tout de suite.
 */
export async function setMenuCardSchedule(ctx: AccessContext, id: string, input: { preset?: string | null; from?: string | null; to?: string | null; yearly?: boolean }, dbx: DB = defaultDb): Promise<CardSchedule | null> {
  assertPermission(ctx, "marketing.manage");
  const before = await getMenuCard(ctx, id, dbx);
  let schedule: CardSchedule | null;
  if (input.preset) {
    schedule = presetSchedule(input.preset, parisDay());
    if (!schedule) throw new MenuCardError("Raccourci inconnu.");
  } else {
    const r = readSchedule(input);
    if (!r.ok) throw new MenuCardError(r.message);
    schedule = r.schedule;
  }
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ schedule, updatedBy: ctx.userId }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.schedule", entityType: "menu_card", entityId: before.id,
      before: { schedule: before.schedule }, after: { schedule } });
  });
  return schedule;
}

/** Cartes (non retirées) d'un établissement, sans contrôle de droits : l'appelant le fait. */
async function cardsOf(organizationId: string, establishmentId: string, dbx: DB) {
  const rows = await dbx.select(cardCols).from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)));
  return rows.map(hydrate);
}

/** Carte du jour d'un établissement (heure de Paris), sans contrôle de droits. */
export async function todayCardUnchecked(organizationId: string, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb): Promise<MenuCardRow | null> {
  const day = parisDay(now);
  const cards = await cardsOf(organizationId, establishmentId, dbx);
  // Un événement du calendrier marketing qui prévoit une carte passe avant les dates et les saisons.
  const ev = await scheduledMenuCard(organizationId, establishmentId, day, dbx);
  return (ev && cards.find((c) => c.id === ev.menuCardId)) || activeCard(cards, day);
}

/** Lien permanent de la carte du jour (créé au premier appel) et carte montrée aujourd'hui. */
export async function menuLink(ctx: AccessContext, establishmentId: string, opts: { create?: boolean } = {}, dbx: DB = defaultDb): Promise<{ token: string | null; url: string | null; today: { id: string; title: string } | null }> {
  assertPermission(ctx, opts.create ? "marketing.manage" : "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.establishments;
  const [e] = await dbx.select({ token: E.menuToken }).from(E).where(and(eq(E.id, establishmentId), eq(E.organizationId, ctx.organizationId)));
  let token = e?.token ?? null;
  if (!token && opts.create) {
    token = randomBytes(18).toString("base64url");
    await dbx.transaction(async (tx) => {
      await tx.update(E).set({ menuToken: token }).where(and(eq(E.id, establishmentId), eq(E.organizationId, ctx.organizationId)));
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "menu_card.link", entityType: "establishment", entityId: establishmentId, after: { link: true } });
    });
  }
  const today = await todayCardUnchecked(ctx.organizationId, establishmentId, new Date(), dbx);
  return { token, url: token ? menuCardPublicUrl(token) : null, today: today ? { id: today.id, title: today.title } : null };
}

/** Planche de QR codes du lien permanent (carte du jour). */
export async function menuLinkQrSheet(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<Uint8Array> {
  const link = await menuLink(ctx, establishmentId, { create: true }, dbx);
  const [e] = await dbx.select({ name: schema.establishments.name }).from(schema.establishments).where(and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)));
  const AP = schema.allergenPages;
  const [ap] = await dbx.select({ id: AP.id }).from(AP).where(and(eq(AP.establishmentId, establishmentId), eq(AP.organizationId, ctx.organizationId), eq(AP.enabled, true)));
  return qrSheetPdf({ name: e?.name ?? "", title: "La carte", url: link.url!, allergens: !!ap });
}

/**
 * Jeton public → carte : jeton d'une carte (v0.379, toujours cette carte), sinon lien permanent d'un établissement
 * (v0.404, carte du jour). Sans session.
 */
async function resolvePublicCard(token: string, dbx: DB): Promise<string | null> {
  if (!tokenRe.test(token)) return null;
  const [own] = await dbx.select({ id: C.id }).from(C).where(and(eq(C.publicToken, token), isNull(C.archivedAt)));
  if (own) return own.id;
  const E = schema.establishments;
  const [e] = await dbx.select({ id: E.id, organizationId: E.organizationId }).from(E).where(eq(E.menuToken, token));
  if (!e) return null;
  return (await todayCardUnchecked(e.organizationId, e.id, new Date(), dbx))?.id ?? null;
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

/* ──────────────── Carte en ligne et plats épuisés (v0.379) ──────────────── */

const tokenRe = /^[A-Za-z0-9_-]{20,40}$/;

/**
 * Met la carte en ligne (page publique /carte/[jeton], à ouvrir avec le QR code des tables) ou la retire.
 * Remise en ligne = nouveau jeton : les QR codes imprimés avant le retrait ne marchent plus.
 */
export async function setMenuCardOnline(ctx: AccessContext, id: string, on: boolean, dbx: DB = defaultDb): Promise<string | null> {
  assertPermission(ctx, "marketing.manage");
  const before = await getMenuCard(ctx, id, dbx);
  if (on && before.publicToken) return before.publicToken;
  if (!on && !before.publicToken) return null;
  const token = on ? randomBytes(18).toString("base64url") : null;
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ publicToken: token, updatedBy: ctx.userId }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: on ? "menu_card.online" : "menu_card.offline", entityType: "menu_card", entityId: before.id,
      before: { online: !!before.publicToken }, after: { online: on } });
  });
  return token;
}

/** Marque un plat « épuisé » pour aujourd'hui (carte en ligne), ou le remet. Enregistré tout de suite, sans « Enregistrer ». */
export async function setMenuCardSoldOut(ctx: AccessContext, id: string, itemId: string, on: boolean, dbx: DB = defaultDb): Promise<string[]> {
  assertPermission(ctx, "marketing.manage");
  const before = await getMenuCard(ctx, id, dbx);
  const it = allItems(before.items, before.layout).find((i) => i.id === itemId);
  if (!it) throw new MenuCardError("Ce texte n'est plus sur la carte.");
  if (on && !canSellOut(current(it, before.edits, before.layout).text)) throw new MenuCardError("Choisissez le nom du plat (pas son prix).");
  const [raw] = await dbx.select({ soldOut: C.soldOut }).from(C).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
  const next = toggleSoldOut(raw?.soldOut, itemId, on);
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ soldOut: next }).where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: on ? "menu_card.sold_out" : "menu_card.back_in_stock", entityType: "menu_card", entityId: before.id,
      after: { item: itemId, text: current(it, before.edits, before.layout).text.slice(0, 120), day: next.day } });
  });
  return next.ids;
}

export type PublicMenuCard = {
  id: string; title: string; establishmentName: string; city: string | null; updatedAt: Date;
  pages: { n: number; w: number; h: number }[]; soldOut: string[]; items: CardItem[]; edits: CardEdits; layout: CardLayout;
  /** Jeton de la page publique des allergènes de l'établissement, si elle est ouverte. */
  allergenToken: string | null;
};

/** Page publique de la carte (sans session) : seules les cartes mises en ligne, non retirées, répondent. */
export async function publicMenuCard(token: string, dbx: DB = defaultDb): Promise<PublicMenuCard | null> {
  const id = await resolvePublicCard(token, dbx);
  if (!id) return null;
  const [r] = await dbx.select({ ...cardCols, organizationId: C.organizationId, pages: S.pages, items: S.items, name: schema.establishments.name, city: schema.establishments.city })
    .from(C).innerJoin(S, eq(S.id, C.sourceId)).innerJoin(schema.establishments, eq(schema.establishments.id, C.establishmentId))
    .where(and(eq(C.id, id), isNull(C.archivedAt)));
  if (!r) return null;
  const card = hydrate(r);
  const AP = schema.allergenPages;
  const [ap] = await dbx.select({ token: AP.token }).from(AP).where(and(eq(AP.establishmentId, card.establishmentId), eq(AP.organizationId, String(r.organizationId)), eq(AP.enabled, true)));
  return {
    id: card.id, title: card.title, establishmentName: r.name, city: r.city ?? null, updatedAt: card.updatedAt,
    pages: parsePages(r.pages).map(({ n, w, h }) => ({ n, w, h })), soldOut: card.soldOut, items: parseItems(r.items), edits: card.edits, layout: card.layout,
    allergenToken: ap?.token ?? null,
  };
}

/** Images des pages de la carte en ligne, gardées en mémoire tant que la carte n'a pas changé (quelques cartes). */
const publicPages = new Map<string, Promise<Buffer[]>>();
export async function publicMenuCardPage(token: string, pageNo: number, dbx: DB = defaultDb): Promise<Buffer | null> {
  const id = await resolvePublicCard(token, dbx);
  if (!id) return null;
  const [r] = await dbx.select({ id: C.id, updatedAt: C.updatedAt, sourceId: C.sourceId, title: C.title, edits: C.edits, layout: C.layout, pages: S.pages, items: S.items, pdf: S.pdf })
    .from(C).innerJoin(S, eq(S.id, C.sourceId)).where(and(eq(C.id, id), isNull(C.archivedAt)));
  if (!r) return null;
  const key = `${r.id}:${r.updatedAt.getTime()}`;
  let job = publicPages.get(key);
  if (!job) {
    const edits = cardEditsSchema.safeParse(r.edits);
    job = cardPdf(new Uint8Array(r.pdf), parsePages(r.pages), parseItems(r.items), edits.success ? edits.data : {}, r.title, parseLayout(r.layout)).then((pdf) => renderPdfPages(pdf));
    for (const k of publicPages.keys()) if (k.startsWith(`${r.id}:`)) publicPages.delete(k);
    publicPages.set(key, job);
    job.catch(() => publicPages.delete(key));
    while (publicPages.size > 8) publicPages.delete(publicPages.keys().next().value!);
  }
  const pages = await job;
  return pages[pageNo - 1] ?? null;
}

/** Adresse de la carte en ligne (v0.379). */
export const menuCardPublicUrl = (token: string) => `${siteUrl()}/carte/${token}`;

/** Planche de QR codes à imprimer pour une carte en ligne (v0.379). */
export async function menuCardQrSheet(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<Uint8Array> {
  const card = await getMenuCard(ctx, id, dbx);
  if (!card.publicToken) throw new MenuCardError("Mettez d'abord la carte en ligne.");
  const [e] = await dbx.select({ name: schema.establishments.name }).from(schema.establishments).where(and(eq(schema.establishments.id, card.establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)));
  const AP = schema.allergenPages;
  const [ap] = await dbx.select({ id: AP.id }).from(AP).where(and(eq(AP.establishmentId, card.establishmentId), eq(AP.organizationId, ctx.organizationId), eq(AP.enabled, true)));
  return qrSheetPdf({ name: e?.name ?? "", title: card.title, url: menuCardPublicUrl(card.publicToken), allergens: !!ap });
}
