/**
 * AltairPDF, « Modifier » (chantier 20, tour 47) : un PDF range « Total : », « 12,50 € » en gras et « net » dans trois
 * morceaux. Un morceau rallongé s'écrivait par-dessus le suivant : toute la phrase est maintenant reposée à la suite.
 */
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import type { PDFDocument, PDFFont } from "pdf-lib";
import { exactFontkit } from "@/lib/documents/pdf-scripts";
import type { Edit } from "./annotate";
import { PdfEngineError } from "./exec";
import { canWrite, plainFonts, writtenWith, type Written } from "./plain-font";
import {
  alignLines,
  alignShift,
  docFonts,
  encodeWith,
  fontVerdict,
  keptSpacing,
  lineSize,
  readTextLines,
  textWidth,
  type Word,
  type TextLine,
} from "./text-edit";

export type Rewrite = Extract<Edit, { t: "remplacer" }>;
type Box = { x: number; y: number; w: number; h: number };

/** Morceaux de la même ligne qui se touchent, à une espace près, de gauche à droite, autour de `e`. Règle pure. */
export function sentenceOf<T extends Box>(e: Box, lines: T[], page: { w: number; h: number }): T[] {
  const near = (a: Box, b: Box) => {
    const high = Math.max(a.h, b.h);
    const gap = ((b.x - (a.x + a.w)) * page.w) / (high * page.h);
    // Même ligne d'écriture : le bas des lettres s'accorde, même quand un morceau est plus grand.
    return Math.abs(a.y + a.h - b.y - b.h) < 0.25 * high && gap > -0.25 && gap < 0.6;
  };
  const row = lines.filter((l) => l.y < e.y + e.h && l.y + l.h > e.y).sort((a, b) => a.x - b.x);
  let from = row.findIndex((l) => Math.abs(l.x - e.x) * page.w < 1 && Math.abs(l.y - e.y) * page.h < 1);
  if (from < 0) return [];
  let to = from;
  while (from > 0 && near(row[from - 1]!, row[from]!)) from--;
  while (to < row.length - 1 && near(row[to]!, row[to + 1]!)) to++;
  return row.slice(from, to + 1);
}

/**
 * Place de chaque morceau (en points depuis le bord de la page) quand certains ont changé de largeur : les espaces entre eux
 * restent, la phrase garde son bord gauche, son centre ou son bord droit. Règle pure.
 */
export function flowed(parts: { x: number; w: number; wide: number }[], align: "g" | "c" | "d"): number[] {
  const [first, last] = [parts[0]!, parts.at(-1)!];
  const span = last.x + last.w - first.x;
  const more = parts.reduce((s, p) => s + p.wide - p.w, 0);
  let shift = alignShift(align, span, span + more);
  return parts.map((p) => {
    const x = p.x + shift;
    shift += p.wide - p.w;
    return x;
  });
}

/** Morceaux voisins regardés au plus pour trouver le bord d'une phrase : une page ordinaire en a quelques dizaines. */
const MOST_BESIDE = 200;

/** Bord que garde une phrase entière, lu sur les phrases voisines : un prix en gras n'est pas « centré » sur la ligne du dessus. */
export function alignOf(row: TextLine[], lines: TextLine[], page: { w: number; h: number }): "g" | "c" | "d" {
  const whole = (r: TextLine[]) => {
    const [a, b] = [r[0]!, r.at(-1)!];
    return { ...a, w: b.x + b.w - a.x };
  };
  const done = new Set(row);
  const all = [whole(row)];
  const [top, end] = [row[0]!.y, row[0]!.y + row[0]!.h];
  const beside = lines.filter((l) => l.y <= end + 5 * l.h && l.y + l.h >= top - 5 * l.h);
  // Page trop chargée pour y chercher un alignement : la phrase garde son bord gauche.
  if (beside.length > MOST_BESIDE) return "g";
  for (const l of beside) {
    if (done.has(l)) continue;
    const other = sentenceOf(l, beside, page);
    for (const o of other) done.add(o);
    all.push(whole(other.length ? other : [l]));
  }
  return alignLines(all)[0]!.align ?? "g";
}

/** Morceau qui garde ses lettres et change seulement de place, de `dx` points vers la droite. */
export type Push = Box & { p: number; dx: number };

/**
 * Phrases dont un morceau change de largeur : nouvelle place des morceaux réécrits (`places`, en points depuis le bord) et
 * déplacement des autres. `widthOf` : largeur en points d'un morceau réécrit.
 */
export async function sentences(
  dir: string,
  path: string,
  edits: Rewrite[],
  pageOf: (n: number) => { w: number; h: number },
  widthOf: (e: Rewrite) => Promise<number>,
  /** Police des mots en lettres dessinées, page par page : les mêmes morceaux que dans l'éditeur. */
  named: (n: number) => (words: Word[]) => Word[],
): Promise<{ pushes: Push[]; places: Map<Rewrite, number> }> {
  const pushes: Push[] = [];
  const places = new Map<Rewrite, number>();
  for (const n of new Set(edits.map((e) => e.p))) {
    const page = pageOf(n);
    const lines = await readTextLines(dir, path, n, named(n));
    const own = edits.filter((e) => e.p === n);
    const same = (a: Box, b: Box) => Math.abs(a.x - b.x) * page.w < 1 && Math.abs(a.y - b.y) * page.h < 1;
    for (const e of own) {
      // Morceau effacé : la suite reste où elle est, un blanc a pu être voulu.
      if (!e.v || places.has(e)) continue;
      // Les autres personnes sont servies entre deux corrections.
      await setImmediate();
      const row = sentenceOf(e, lines, page);
      if (row.length < 2) continue;
      const parts = await Promise.all(
        row.map(async (l) => {
          const edit = own.find((o) => same(o, l));
          const w = l.w * page.w;
          return { l, edit, x: l.x * page.w, w, wide: edit?.v ? await widthOf(edit) : w };
        }),
      );
      if (parts.every((b) => Math.abs(b.wide - b.w) < 0.5)) continue;
      let at = flowed(parts, alignOf(row, lines, page));
      // Un texte juste avant sur la même ligne (paragraphe justifié) : la phrase ne recule pas dessus.
      const start = row[0]!;
      const level = (l: Box) => l.y < start.y + start.h * 0.7 && l.y + l.h > start.y + start.h * 0.3;
      const before = lines.filter((l) => l.x < start.x && level(l));
      if (before.some((l) => (l.x + l.w) * page.w > at[0]! - 2)) at = flowed(parts, "g");
      const end = at.at(-1)! + parts.at(-1)!.wide;
      // Phrase devenue plus longue que la page : reposée, sa fin sortirait du papier.
      if (at[0]! < 0 || end > page.w) continue;
      parts.forEach(({ l, edit, x }, i) => {
        const dx = at[i]! - x;
        if (edit?.v) places.set(edit, at[i]!);
        else if (!edit && Math.abs(dx) > 0.1) pushes.push({ p: n, dx, x: l.x, y: l.y, w: l.w, h: l.h });
      });
    }
  }
  return { pushes, places };
}

/** De quoi écrire chaque ligne corrigée : police, taille, espacement et largeur en points sur une page de taille `shown`. */
export function linePen(dir: string, doc: PDFDocument, drawn: ReadonlyMap<Rewrite, { size: number }>) {
  doc.registerFontkit(exactFontkit);
  const fonts = docFonts(doc);
  const fallbacks = new Map<string, PDFFont>();
  const fontFor = plainFonts(doc);
  return async (e: Rewrite, shown: { w: number; h: number }) => {
    const { verdict, font: docFont, fallback } = await fontVerdict(dir, fonts, e.f, e.o, e.v);
    // Taille et ligne de base tirées du cadre exact lu par Poppler (hauteur = ascendante + descendante de la police).
    const span = docFont ? docFont.ascent + docFont.descent : 0;
    const old = docFont ? encodeWith(docFont.codes, e.o) : null;
    const natural = docFont && old && !old.missing.length ? textWidth(docFont, old.hex, old.blanks) : null;
    // Lettres dessinées : la taille lue est devinée, celle de la page ou la largeur de la ligne la donnent.
    const read = lineSize(e.h * shown.h, span, e.s);
    const exact = drawn.get(e)?.size ?? (docFont?.drawn && natural ? (e.w * shown.w) / natural : 0);
    const size = exact > read * 0.4 && exact < read * 2.5 ? exact : read;
    const coded = verdict.mode === "meme" && docFont ? encodeWith(docFont.codes, e.v) : null;
    const same = coded?.hex ?? null;
    let ff: PDFFont | null = null;
    let line: Written | null = null;
    if (same === null) {
      ff = fallbacks.get(fallback!.file) ?? null;
      if (!ff) {
        ff = await doc.embedFont(await readFile(fallback!.file), { subset: true });
        fallbacks.set(fallback!.file, ff);
      }
      // Lettres d'une autre écriture : mieux vaut une police voisine complète qu'un carré vide.
      line = canWrite(ff, e.v) ? writtenWith([{ text: e.v, font: ff }]) : await fontFor(e.v);
      if (!line)
        throw new PdfEngineError(`« ${e.v.slice(0, 30)} » contient un caractère que la police ne sait pas écrire.`);
    }
    // Largeur exacte de la nouvelle ligne (chasses de la police) : une ligne centrée ou à droite garde son axe.
    const oldW = e.w * shown.w;
    const em = coded ? textWidth(docFont!, coded.hex, coded.blanks) : null;
    const oldEm = same !== null ? natural : null;
    // Ligne justifiée ou titre espacé : la nouvelle ligne garde cet espacement.
    const kept =
      em !== null && oldEm !== null
        ? keptSpacing({ text: e.o, width: oldW, natural: oldEm * size }, { text: e.v, natural: em * size }, size)
        : { word: 0, letter: 0 };
    const spaced = kept.word * (e.v.split(" ").length - 1) + kept.letter * (e.v.length - 1);
    // Police voisine plus large que celle du PDF : resserrée comme l'était l'ancienne ligne, sinon elle déborderait.
    const wide = ff && canWrite(ff, e.o) ? ff.widthOfTextAtSize(e.o, size) : 0;
    const squeeze = wide > 0 ? Math.min(1, Math.max(0.7, oldW / wide)) : 1;
    const width = line
      ? line.width(size) * squeeze
      : em !== null
        ? em * size + spaced
        : (oldW * e.v.length) / Math.max(1, e.o.length);
    return { verdict, docFont, size, span, coded, line, kept, squeeze, width };
  };
}
