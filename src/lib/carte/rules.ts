/**
 * Ma carte (module Marketing, v0.274) : la carte du restaurant déposée en PDF, puis modifiée dans ALTAIR.
 *
 * Principe : la page d'origine reste telle quelle (fond, images, cadres, polices) ; chaque texte lu dans le PDF devient
 * une zone modifiable à sa place. Un texte modifié est masqué par une pastille de la couleur du fond lue sous le texte,
 * puis réécrit avec une police standard du PDF proche (avec ou sans empattement, gras, italique), à la même taille et
 * couleur, réduite si le nouveau texte est plus long que la place d'origine. Règles pures, sans base ni navigateur.
 */
import { z } from "zod";
import { printable, textWidth, type FontFace } from "@/lib/affichage/rules";

/**
 * `ref` (v0.312) : nom de la police dans le PDF (« BAAAAA+Alice-Regular ») ; le texte modifié reprend cette police,
 * extraite du PDF d'origine, quand elle contient tous ses caractères (sinon la police standard la plus proche).
 */
export type CardFont = { serif: boolean; bold: boolean; italic: boolean; ref?: string };
/** Texte lu dans le PDF. Coordonnées en points PDF depuis le haut gauche de la page ; `y` = ligne de base. */
export type CardItem = {
  id: string;
  page: number;
  x: number;
  y: number;
  /** Largeur d'origine (points). */
  w: number;
  size: number;
  font: CardFont;
  /** Couleur du texte et du fond sous le texte, lues sur le rendu de la page. */
  color: string;
  bg: string;
  text: string;
  /**
   * Calage : à droite (colonne de prix alignée à droite, un texte plus long s'étend vers la gauche) ou centré (titre
   * au milieu de la page, il s'étend des deux côtés). Absent : à gauche.
   */
  align?: "right" | "center";
  /** Largeur disponible (points) avant le texte voisin de la même ligne ou la marge : un texte plus long l'occupe avant d'être réduit. */
  room?: number;
};
export type CardPage = { n: number; w: number; h: number };
/** Modifications d'une version de la carte : nouveau texte par élément (chaîne vide = texte effacé). */
export type CardEdits = Record<string, string>;

/** Taille maximale d'une carte (v0.278 : 25 Mo, envoyée en morceaux ; 4,5 Mo avant). */
export const MAX_CARD_BYTES = 25 * 1024 * 1024;
/** Envoi en morceaux (v0.278) : chaque morceau reste sous la limite d'une action serveur (5 Mo) et du proxy (6 Mo). */
export const CARD_CHUNK_BYTES = 3 * 1024 * 1024;
export const cardChunkCount = (size: number) => Math.max(1, Math.ceil(size / CARD_CHUNK_BYTES));
/** « 6,8 Mo » */
export const frMegabytes = (bytes: number) => `${(Math.round((bytes / (1024 * 1024)) * 10) / 10).toLocaleString("fr-FR")} Mo`;
export const MAX_CARD_PAGES = 8;
export const MAX_ITEM_TEXT = 300;

const hex = /^#[0-9a-f]{6}$/;
export const cardEditsSchema = z.record(z.string().regex(/^p\d+-\d+$/), z.string().max(MAX_ITEM_TEXT, `Un texte de la carte fait ${MAX_ITEM_TEXT} caractères au plus`)).refine((r) => Object.keys(r).length <= 3000, "Trop de modifications");

/** Police standard du PDF la plus proche (métriques communes à l'aperçu et à l'export). */
export function standardFace(f: CardFont): FontFace {
  return { family: f.serif ? "classique" : "moderne", bold: f.bold };
}
/** Nom CSS de la police d'origine servie pour l'aperçu (v0.312, `@font-face` déclaré par l'éditeur). */
export const cssFontName = (ref: string) => `carte-${ref.replace(/[^A-Za-z0-9_-]/g, "_")}`;
/**
 * Police d'aperçu dans le navigateur : la police d'origine de la carte puis celles de sa famille (`stacks`, v0.312),
 * puis la police standard la plus proche (celle du PDF exporté quand la police d'origine n'a pas les caractères).
 */
export const cssFont = (f: CardFont, stacks?: Record<string, string[]>) => ({
  fontFamily: `${(f.ref ? stacks?.[f.ref] ?? [f.ref] : []).map((r) => `"${cssFontName(r)}", `).join("")}${f.serif ? "'Times New Roman', Times, 'Liberation Serif', serif" : "Helvetica, Arial, 'Liberation Sans', sans-serif"}`,
  fontWeight: f.bold ? 700 : 400,
  fontStyle: f.italic ? "italic" : "normal",
});

/** Indices de police depuis le nom PostScript du PDF (« ABCDEF+Montserrat-SemiBold », « Times-Italic »). */
export function fontFromName(name: string | null | undefined, family?: string | null): CardFont {
  const ref = (name ?? "").trim().slice(0, 120);
  const n = (name ?? "").replace(/^[A-Z]{6}\+/, "").toLowerCase();
  const serif = /times|serif(?!.*sans)|garamond|georgia|baskerville|bodoni|didot|playfair|merriweather|lora|cormorant|libre ?baskerville|caslon|palatino|book|minion|crimson|roboto ?slab|slab/.test(n)
    || (!/sans|grotesk|helvetica|arial|inter|montserrat|roboto|lato|open|poppins|raleway|futura|gotham|avenir|nunito|source sans|work sans/.test(n) && family === "serif");
  return {
    serif,
    bold: /bold|black|heavy|semibold|demi|extrabold|ultra/.test(n),
    italic: /italic|oblique/.test(n),
    ...(ref && /^[\x21-\x7e]+$/.test(ref) ? { ref } : {}),
  };
}

/** Taille d'affichage d'un texte modifié : celle d'origine, réduite (jusqu'à 60 %) s'il dépasse la place d'origine. */
export function fittedSize(item: CardItem, text: string): number {
  const face = standardFace(item.font);
  const w = textWidth(printable(text), item.size, face);
  const room = Math.max(item.w, item.room ?? 0, item.size * 2);
  if (w <= room * 1.02) return item.size;
  return Math.round(Math.max(item.size * 0.6, Math.floor((item.size * room) / w * 10) / 10) * 10) / 10;
}

/**
 * Place d'un texte modifié : abscisse d'écriture (calé à gauche, ou à droite pour une colonne de prix alignée à droite)
 * et zone masquée qui couvre l'ancien et le nouveau texte (un peu plus large pour l'anticrénelage).
 */
export function placement(item: CardItem, newWidth: number) {
  const drawX = item.align === "right" ? item.x + item.w - newWidth : item.align === "center" ? item.x + (item.w - newWidth) / 2 : item.x;
  const pad = item.size * 0.12;
  const left = Math.min(item.x, drawX), right = Math.max(item.x + item.w, drawX + newWidth);
  return { drawX, box: { x: left - pad, y: item.y - item.size * 0.92, w: right - left + 2 * pad, h: item.size * 1.18 } };
}

/**
 * Mise en place des textes lus : colonnes calées à droite (au moins 3 textes d'une page dont le bord droit tombe au même
 * endroit à 1,5 pt près alors que leur bord gauche varie, comme « 9,50 € », « 11 € », « 10,50 € »), textes centrés sur la
 * page (titres), et place libre de chaque texte jusqu'au voisin de la même ligne ou jusqu'à la marge.
 */
export function layoutItems(items: CardItem[], pageWidths: Record<number, number>): CardItem[] {
  const out = items.map((i) => ({ ...i }));
  const byPage = new Map<number, CardItem[]>();
  for (const i of out) byPage.set(i.page, [...(byPage.get(i.page) ?? []), i]);
  for (const [page, list] of byPage) {
    const W = pageWidths[page] ?? 0;
    for (const a of list) {
      const right = a.x + a.w;
      const group = list.filter((b) => Math.abs(b.x + b.w - right) <= 1.5);
      if (group.length < 3) continue;
      const lefts = group.map((b) => b.x);
      if (Math.max(...lefts) - Math.min(...lefts) > 2) for (const b of group) b.align = "right";
    }
    for (const a of list) {
      const sameLine = list.filter((b) => b !== a && Math.abs(b.y - a.y) < Math.max(a.size, b.size) * 0.6);
      const gap = a.size * 0.8;
      const margin = W ? Math.min(36, W * 0.06) : 0;
      const nextLeft = Math.min(W ? W - margin : a.x + a.w, ...sameLine.filter((b) => b.x >= a.x + a.w - 0.5).map((b) => b.x - gap));
      const prevRight = Math.max(margin, ...sameLine.filter((b) => b.x + b.w <= a.x + 0.5).map((b) => b.x + b.w + gap));
      if (!a.align && W && !sameLine.length && Math.abs(a.x + a.w / 2 - W / 2) <= W * 0.02 && a.w < W * 0.8) a.align = "center";
      const room = a.align === "right" ? a.x + a.w - prevRight
        : a.align === "center" ? 2 * Math.min(a.x + a.w / 2 - prevRight, nextLeft - (a.x + a.w / 2))
        : nextLeft - a.x;
      a.room = Math.round(Math.max(a.w, room) * 100) / 100;
    }
  }
  return out;
}

/** Texte affiché pour un élément (modifié ou d'origine). */
export const itemText = (item: CardItem, edits: CardEdits) => (item.id in edits ? edits[item.id]! : item.text);
export const isEdited = (item: CardItem, edits: CardEdits) => item.id in edits && edits[item.id] !== item.text;

/* ──────────────── Prix ──────────────── */

/** Un élément est un prix : « 9,50 € », « 12 », « 12.5 », « 24€ », « € 18 ». */
export const PRICE_RE = /^(?:€\s?)?(\d{1,4})(?:[.,](\d{1,2}))?\s?(?:€|eur|euros?)?$/i;
export const isPrice = (text: string) => PRICE_RE.test(text.trim());

/** Arrondi d'une hausse de prix : au centime, aux 10 centimes ou aux 50 centimes. */
export const ROUNDINGS = { "0.01": "Au centime", "0.1": "Aux 10 centimes", "0.5": "Aux 50 centimes" } as const;
export type Rounding = keyof typeof ROUNDINGS;

/**
 * Nouveau prix après une hausse (ou baisse) en pour cent, arrondi au-dessus, dans le même format que l'original
 * (virgule, « € » collé ou non). Calcul en centimes entiers, jamais en flottant.
 */
export function bumpPrice(text: string, percentTenths: number, rounding: Rounding): string | null {
  return adjustPrice(text, { percentTenths }, rounding);
}

/** Changement de prix : en pour cent (dixièmes de %, 35 = +3,5 %) ou en euros (centimes, 100 = +1 €, -50 = -0,50 €). */
export type PriceChange = { percentTenths: number } | { euroCents: number };

/** Nouveau prix après un changement en % ou en € ; jamais sous 0 €. */
export function adjustPrice(text: string, change: PriceChange, rounding: Rounding): string | null {
  const t = text.trim();
  if (!PRICE_RE.test(t)) return null;
  const m = /(\d{1,4})(?:([.,])(\d{1,2}))?/.exec(t)!;
  const cents = Number(m[1]) * 100 + (m[3] ? Number(m[3].padEnd(2, "0")) : 0);
  const step = rounding === "0.5" ? 50 : rounding === "0.1" ? 10 : 1;
  const raw = "euroCents" in change ? cents + change.euroCents : Math.ceil((cents * (1000 + change.percentTenths)) / 1000);
  const next = Math.max(0, Math.ceil(raw / step) * step);
  const euros = Math.floor(next / 100), c = next % 100;
  const num = m[3] || c !== 0 ? `${euros}${m[2] ?? ","}${String(c).padStart(2, "0")}` : String(euros);
  return t.slice(0, m.index) + num + t.slice(m.index + m[0].length);
}

/** Montant saisi en euros (« 1 », « +2 », « -0,50 », « 1,5 € ») en centimes ; null si illisible, nul ou au-delà de 100 €. */
export function parseEuroChange(raw: string): number | null {
  const m = /^([+-]?)(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(raw.replace(/−/g, "-").replace(/\s|€|eur(os?)?/gi, ""));
  if (!m) return null;
  const cents = (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? "0").padEnd(2, "0")));
  return cents === 0 || Math.abs(cents) > 10_000 ? null : cents;
}

/** Nom de fichier d'export : « carte-hiver-2026.pdf ». */
export function cardFileName(title: string): string {
  const slug = title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "carte";
  return `${slug.startsWith("carte") ? "" : "carte-"}${slug}.pdf`;
}

export const isHex = (v: string) => hex.test(v);

/** Relecture des textes enregistrés (jsonb) : un élément mal formé est écarté, jamais affiché au hasard. */
const itemSchema = z.object({
  id: z.string().regex(/^p\d+-\d+$/), page: z.number().int().min(1).max(MAX_CARD_PAGES),
  x: z.number().finite(), y: z.number().finite(), w: z.number().finite().min(0), size: z.number().finite().min(1).max(500),
  font: z.object({ serif: z.boolean(), bold: z.boolean(), italic: z.boolean(), ref: z.string().max(120).regex(/^[\x21-\x7e]+$/).optional() }),
  color: z.string().regex(hex), bg: z.string().regex(hex), text: z.string().max(MAX_ITEM_TEXT), align: z.enum(["right", "center"]).optional(), room: z.number().finite().min(0).optional(),
});
export function parseItems(v: unknown): CardItem[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((r) => { const p = itemSchema.safeParse(r); return p.success ? [p.data] : []; });
}

/** Ne garde que les modifications d'éléments qui existent et qui changent vraiment le texte. */
export function cleanEdits(items: CardItem[], edits: CardEdits): CardEdits {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: CardEdits = {};
  for (const [id, t] of Object.entries(edits)) {
    const it = byId.get(id);
    const v = t.replace(/\s+/g, " ").trim();
    if (it && v !== it.text) out[id] = v;
  }
  return out;
}

/** Hausse de tous les prix de la carte (en dixièmes de %, ex. 35 = +3,5 %, ou en euros), sur le texte affiché aujourd'hui. */
export function bumpAllPrices(items: CardItem[], edits: CardEdits, change: number | PriceChange, rounding: Rounding): { edits: CardEdits; changed: number } {
  const c: PriceChange = typeof change === "number" ? { percentTenths: change } : change;
  const out: CardEdits = { ...edits };
  let changed = 0;
  for (const it of items) {
    const next = adjustPrice(itemText(it, edits), c, rounding);
    if (next !== null && next !== itemText(it, edits)) { out[it.id] = next; changed += 1; }
  }
  return { edits: cleanEdits(items, out), changed };
}

export const SEASONS = { hiver: "Hiver", printemps: "Printemps", ete: "Été", automne: "Automne" } as const;
export type Season = keyof typeof SEASONS;
export const isSeason = (v: unknown): v is Season => typeof v === "string" && v in SEASONS;
