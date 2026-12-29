/**
 * Autres écritures dans les PDF (C06-156) : noms et produits en chinois, en arabe, en cyrillique… Helvetica ne sait écrire
 * que l'alphabet d'Europe de l'Ouest, ces lettres sortaient toutes « ? ». Une police du serveur prend le relais pour elles
 * seules, rangée dans le fichier avec les seuls caractères utilisés. Rien ne change pour un document sans ces lettres.
 */
import "@/lib/documents/pdf-rapide";
import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import type { Color, PDFDocument, PDFFont, PDFPage } from "pdf-lib";
import { dUnTrait, parEtapes, type Etapes } from "@/lib/imports/par-etapes";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";

const DEJAVU = "/usr/share/fonts/truetype/dejavu/DejaVuSans";
const FONTS = "/usr/share/fonts/truetype";
/** Dans l'ordre d'essai : arabe, hébreu, cyrillique, grec ; chinois et japonais ; coréen ; thaï. */
const FILES = [
  { regular: `${DEJAVU}.ttf`, bold: `${DEJAVU}-Bold.ttf` },
  { regular: "/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf", bold: null },
  { regular: `${FONTS}/nanum/NanumGothic.ttf`, bold: `${FONTS}/nanum/NanumGothicBold.ttf` },
  { regular: `${FONTS}/tlwg/Garuda.ttf`, bold: `${FONTS}/tlwg/Garuda-Bold.ttf` },
];

const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** Suite écrite de droite à gauche : de sa première lettre à sa dernière lettre ou son dernier nombre, sans mot latin entre. */
const RTL_SPAN =
  /[\p{Script=Arabic}\p{Script=Hebrew}](?:[^\p{L}\n]*(?:[\p{Script=Arabic}\p{Script=Hebrew}]|[0-9٠-٩]))*/gu;
/** Un nombre, une date ou une heure restent d'un seul tenant ; le reste se coupe en mots et en signes. */
const TOKENS = /[0-9٠-٩]+(?:[.,:/-][0-9٠-٩]+)*|\p{L}+|[^\p{L}0-9٠-٩]/gu;
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "«": "»", "»": "«" };

/**
 * Ordre d'affichage d'une ligne : une suite arabe ou hébraïque se lit de droite à gauche, ses nombres restent de gauche à
 * droite. Les morceaux rendus se tracent l'un après l'autre ; la police inverse et lie elle-même les lettres d'un mot.
 */
export function visualOrder(line: string): string[] {
  if (!RTL.test(line)) return [line];
  const out: string[] = [];
  let at = 0;
  for (const m of line.matchAll(RTL_SPAN)) {
    if (m.index > at) out.push(line.slice(at, m.index));
    let span = m[0];
    // « (غرفة 12) » : la parenthèse ouverte dans la suite se referme avec elle.
    const close = line[m.index + span.length];
    if (close && MIRROR[close] && span.lastIndexOf(MIRROR[close]) > span.lastIndexOf(close)) span += close;
    out.push(...(span.match(TOKENS) ?? []).reverse().map((t) => MIRROR[t] ?? t));
    at = m.index + span.length;
  }
  if (at < line.length) out.push(line.slice(at));
  return out;
}

type Subset = { loca: { version?: 0 | 1 }; _addGlyph?(gid: number): number };

/**
 * fontkit range les lettres gardées bout à bout, mais note leur place divisée par deux dans un petit fichier : après une
 * lettre de taille impaire (courant dans la police chinoise), toutes les suivantes s'affichaient vides. Places entières ici.
 */
export const exactFontkit = {
  create(file: Uint8Array) {
    const font = fontkit.create(file) as unknown as { characterSet: number[]; createSubset(): Subset };
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset = createSubset();
      const add = subset._addGlyph?.bind(subset);
      if (add)
        subset._addGlyph = (gid) => {
          subset.loca.version = 1;
          return add(gid);
        };
      return subset;
    };
    return font;
  },
} as unknown as typeof fontkit;

export interface PdfPen {
  /** Cette lettre, absente d'Helvetica, sera-t-elle écrite quand même ? */
  knows(c: string): boolean;
  width(text: string, font: PDFFont, size: number): number;
  draw(page: PDFPage, text: string, o: { x: number; y: number; size: number; font: PDFFont; color?: Color }): void;
}

/** Sans autre écriture : exactement les appels d'avant. */
const PLAIN: PdfPen = {
  knows: () => false,
  width: (t, font, size) => font.widthOfTextAtSize(t, size),
  draw: (page, t, o) => page.drawText(t, o),
};

/** Le stylo de chaque police Helvetica d'un document qui contient une autre écriture. */
const pens = new WeakMap<PDFFont, PdfPen>();
const penOf = (font: PDFFont) => pens.get(font) ?? PLAIN;

/** À la place de `font.widthOfTextAtSize` et `page.drawText` dans un document préparé par `pdfPen`. */
export const textWidth = (font: PDFFont, text: string, size: number) => penOf(font).width(text, font, size);
export const drawText = (page: PDFPage, text: string, o: Parameters<PdfPen["draw"]>[2]) =>
  penOf(o.font).draw(page, text, o);
/**
 * Nombre de lettres du début du texte qui tiennent dans la largeur, `end` compris (une au moins). Cherché par moitiés : ôter une
 * lettre à la fois et tout remesurer prenait dix secondes sur une mercuriale aux noms longs (C13-205).
 */
export function fittingLength(font: PDFFont, text: string, size: number, width: number, end = ""): number {
  const fits = (n: number) => textWidth(font, text.slice(0, n) + end, size) <= width;
  let kept = 1,
    over = text.length + 1;
  while (over - kept > 1) {
    const middle = (kept + over) >> 1;
    if (fits(middle)) kept = middle;
    else over = middle;
  }
  // Deux lettres qui se rapprochent (« AV ») : une de plus peut tenir là où la précédente dépassait.
  for (const n of [kept + 2, kept + 1]) if (n <= text.length && fits(n)) return n;
  return kept;
}
/** Le texte s'il tient dans la largeur, sinon son plus long début suivi de « ... ». */
export const fitText = (font: PDFFont, text: string, size: number, width: number): string =>
  textWidth(font, text, size) <= width ? text : `${text.slice(0, fittingLength(font, text, size, width, "..."))}...`;
/** Cette lettre, absente de la police, sera-t-elle écrite quand même ? Sinon `pdfFallback`. */
export const canDraw = (font: PDFFont, c: string) => penOf(font).knows(c);

/** Tous les textes d'un contenu, quel que soit son rangement (blocs, tableaux, légendes). */
function* textes(v: unknown): Generator<string, void, void> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* textes(x);
  else if (v && typeof v === "object" && !ArrayBuffer.isView(v)) for (const x of Object.values(v)) yield* textes(x);
}

/** Voyelle ou ton qui s'accroche à une lettre thaïe : sans lui, le mot change. Les accents latins n'en sont pas. */
const OWN_MARK = /(?=\p{M})\P{Script=Inherited}/u;

/** Lettres que ni Helvetica ni une lettre de base équivalente ne savent rendre. */
export const foreignLetters = (content: unknown, charset: ReadonlySet<number>): Set<string> =>
  dUnTrait(lettresEtrangeres(content, charset));

function* lettresEtrangeres(content: unknown, charset: ReadonlySet<number>): Etapes<Set<string>> {
  const out = new Set<string>();
  const seen = new Set<string>();
  let lus = 0;
  for (const t of textes(content)) {
    if (++lus % 500 === 0) yield;
    for (const c of pdfCompose(t)) {
      const code = c.codePointAt(0)!;
      if (code < 0x100 || seen.has(c)) continue;
      seen.add(c);
      if (!charset.has(code) && (OWN_MARK.test(c) || pdfFallback(c, charset) === "?")) out.add(c);
    }
  }
  return out;
}

/**
 * De quoi écrire `content` dans ce PDF. `plain` et `bold` : les deux Helvetica du document, pour que le gras reste gras.
 * Une lettre qu'aucune police du serveur ne connaît reste un « ? », comme avant.
 */
export async function pdfPen(
  doc: PDFDocument,
  content: unknown,
  plain: PDFFont,
  bold: PDFFont,
  ...others: PDFFont[]
): Promise<PdfPen> {
  const charset = new Set(plain.getCharacterSet());
  const missing = await parEtapes(lettresEtrangeres(content, charset));
  if (!missing.size) return PLAIN;
  const by = new Map<string, { regular: PDFFont; bold: PDFFont }>();
  doc.registerFontkit(exactFontkit);
  for (const f of FILES) {
    const todo = [...missing].filter((c) => !by.has(c));
    if (!todo.length) break;
    const file = await readFile(f.regular).catch(() => null);
    if (!file) continue;
    const known = new Set(exactFontkit.create(file).characterSet);
    const mine = todo.filter((c) => known.has(c.codePointAt(0)!));
    if (!mine.length) continue;
    const regular = await doc.embedFont(file, { subset: true });
    const heavy = f.bold ? await readFile(f.bold).catch(() => null) : null;
    const pair = { regular, bold: heavy ? await doc.embedFont(heavy, { subset: true }) : regular };
    for (const c of mine) by.set(c, pair);
  }
  if (!by.size) return PLAIN;

  /** Une ligne en morceaux d'une seule police, dans l'ordre où ils se tracent. */
  const runs = (text: string, font: PDFFont) => {
    const out: { t: string; font: PDFFont }[] = [];
    for (const piece of visualOrder(text)) {
      const start = out.length;
      for (const c of piece) {
        const pair = by.get(c);
        const f = pair ? (font === bold ? pair.bold : pair.regular) : font;
        const last = out.length > start ? out.at(-1)! : null;
        if (last?.font === f) last.t += c;
        else out.push({ t: c, font: f });
      }
    }
    return out;
  };
  const mixed = (text: string) => {
    for (const c of text) if (by.has(c)) return true;
    return false;
  };
  const pen: PdfPen = {
    knows: (c) => by.has(c),
    width: (t, font, size) =>
      mixed(t)
        ? runs(t, font).reduce((a, r) => a + r.font.widthOfTextAtSize(r.t, size), 0)
        : font.widthOfTextAtSize(t, size),
    draw: (page, t, o) => {
      if (!mixed(t)) return page.drawText(t, o);
      let x = o.x;
      for (const r of runs(t, o.font)) {
        page.drawText(r.t, { ...o, x, font: r.font });
        x += r.font.widthOfTextAtSize(r.t, o.size);
      }
    },
  };
  for (const f of [plain, bold, ...others]) pens.set(f, pen);
  return pen;
}
