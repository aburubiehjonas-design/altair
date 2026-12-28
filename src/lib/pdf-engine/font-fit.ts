/**
 * AltairPDF, « Même mise en page » : chaque texte garde dans Word la largeur qu'il a dans le PDF. Une police du PDF devient
 * la police d'Office la plus proche, rarement aussi large : les mots se chevauchaient ou sortaient de la page. L'échelle
 * des lettres (`w:w`) est réglée cadre par cadre sur la largeur lue par Poppler. Règles pures.
 */
import { Encodings, Font, FontNames } from "@pdf-lib/standard-fonts";
import { balises } from "@/lib/files/balises";
import { pushTo } from "@/lib/cache/memo";
import { fontOf, isCode } from "./font-names";
import { plainXml } from "./parse";
import type { PlacedWord } from "./rows";

const EMU = 12_700;
/** Arial Narrow, en fraction de la largeur d'Arial. */
const NARROW = 0.82;
/** Polices dont les largeurs sont connues d'avance : ordinaire, grasse, italique, grasse italique. */
const KNOWN: Record<string, [FontNames, FontNames, FontNames, FontNames]> = {
  Arial: [FontNames.Helvetica, FontNames.HelveticaBold, FontNames.HelveticaOblique, FontNames.HelveticaBoldOblique],
  "Times New Roman": [
    FontNames.TimesRoman,
    FontNames.TimesRomanBold,
    FontNames.TimesRomanItalic,
    FontNames.TimesRomanBoldItalic,
  ],
  "Courier New": [FontNames.Courier, FontNames.CourierBold, FontNames.CourierOblique, FontNames.CourierBoldOblique],
};

/** Largeur d'un texte à la taille d'un point ; null si la police ou une lettre n'est pas connue. */
function widthIn(family: string, bold: boolean, italic: boolean, text: string): number | null {
  const faces = KNOWN[family === "Arial Narrow" ? "Arial" : family];
  if (!faces) return null;
  const font = Font.load(faces[(bold ? 1 : 0) + (italic ? 2 : 0)]!);
  let width = 0;
  for (const c of text) {
    const point = c.codePointAt(0)!;
    if (!Encodings.WinAnsi.canEncodeUnicodeCodePoint(point)) return null;
    width += font.getWidthOfGlyph(Encodings.WinAnsi.encodeUnicodeCodePoint(point).name) ?? 0;
  }
  return ((family === "Arial Narrow" ? NARROW : 1) * width) / 1000;
}

type Place = { line: PlacedWord[]; at: number };
export type Places = Map<string, Place[]>;
/** Mots de la page rangés par leur bord gauche, au point près. */
export function placesOf(lines: PlacedWord[][]): Places {
  const places = new Map<string, Place[]>();
  for (const line of lines) line.forEach((w, at) => pushTo(places, String(Math.round(w.x0)), { line, at }));
  return places;
}
/** Mots essayés au plus pour un cadre : une colonne de chiffres en a des centaines au même bord. */
const MOST_TRIED = 400;

/**
 * Où finit dans le PDF un texte qui commence en (x, y) ; null s'il ne s'y retrouve pas. `next` : début du mot suivant de la
 * même ligne.
 */
export function extentOf(places: Places, x: number, y: number, size: number, said: string) {
  const words = said.trim().split(/\s+/);
  // Un texte commence parfois par une espace.
  const from = Math.round(x + (/^\s/.test(said) ? 0.27 * size : 0));
  for (const by of [0, 1, -1])
    for (const { line, at } of (places.get(String(from + by)) ?? []).slice(0, MOST_TRIED)) {
      const [first, last] = [line[at]!, line[at + words.length - 1]];
      if (last && first.text === words[0] && last.text === words.at(-1) && Math.abs(first.y0 - y) < size)
        return {
          x0: first.x0,
          x1: last.x1,
          next: line[at + words.length]?.x0,
          /** Mots seuls : un texte justifié étire ses espaces. */
          solid: line.slice(at, at + words.length).reduce((sum, w) => sum + w.x1 - w.x0, 0),
        };
    }
  return null;
}

/** Rang, espaces non comprises, des lettres après lesquelles un mot finit dans le PDF ; vide si le texte ne s'y retrouve pas. */
export function wordEnds(places: Places, x: number, y: number, size: number, said: string): Set<number> {
  const solid = said.replace(/\s+/g, "");
  for (const by of [0, 1, -1])
    for (const { line, at } of (places.get(String(Math.round(x) + by)) ?? []).slice(0, MOST_TRIED)) {
      const ends = new Set<number>();
      let n = 0;
      if (Math.abs(line[at]!.y0 - y) >= size) continue;
      for (let i = at; i < line.length && n < solid.length && solid.startsWith(line[i]!.text, n); i++)
        ends.add((n += line[i]!.text.length));
      if (n === solid.length) return ends;
    }
  return new Set();
}

/** Ce que le document dit d'une police : largeur de ses textes, pour une taille d'un point, et dans chaque police d'Office. */
type Seen = { own: number; arial: number; times: number; letters: number };
export type Fits = Map<string, Seen>;
/** Polices suivies au plus par document. */
const MOST_FONTS = 200;

/** Police d'Office d'un nom de code : celle dont la largeur est la plus proche. */
export function closest(name: string, fits: Fits): string | undefined {
  const seen = isCode(name) ? fits.get(name) : undefined;
  if (!seen?.own) return undefined;
  if (/Condensed/.test(name)) return "Arial Narrow";
  const off = (width: number) => Math.abs(Math.log(width / seen.own));
  return (
    [
      ["Times New Roman", off(seen.times)],
      ["Arial", off(seen.arial)],
      ["Arial Narrow", off(seen.arial * NARROW)],
    ] as const
  ).reduce((a, b) => (b[1] < a[1] ? b : a))[0];
}

/** Morceaux d'un texte, chacun avec son gras et son italique. */
export type Piece = { bold: boolean; italic: boolean; text: string };
/** Largeur de morceaux qui se suivent. */
export function widthOf(family: string, pieces: Piece[]): number | null {
  let width = 0;
  for (const { bold, italic, text } of pieces) {
    const w = widthIn(family, bold, italic, text);
    if (w === null) return null;
    width += w;
  }
  return width;
}

/** Un cadre d'une seule police, tel que LibreOffice l'écrit, et la largeur de son texte dans le PDF. */
type Weighed = { name: string; pieces: Piece[]; own: number | null };

/** Un texte d'une seule police et d'une seule taille : sa largeur dans le PDF, ajoutée à ce que l'on sait de sa police. */
export function weigh(
  { name, size, x, y, runs }: { name: string; size: number; x: number; y: number; runs: Piece[] },
  places: Places,
  fits: Fits,
): Weighed | null {
  const looks = fontOf(name);
  const said = runs.map((r) => r.text).join("");
  if (!said.trim() || said.length > 1_000 || !(size > 0)) return null;
  const pieces = runs.map((r) => ({ ...r, bold: r.bold || looks.bold, italic: r.italic || looks.italic }));
  // Les espaces des deux bouts ne comptent pas dans la largeur lue.
  pieces[0]!.text = pieces[0]!.text.trimStart();
  pieces.at(-1)!.text = pieces.at(-1)!.text.trimEnd();
  const real = extentOf(places, x, y, size, said);
  const own = real && (real.x1 - real.x0) / size;
  const solid = pieces.map((p) => ({ ...p, text: p.text.replace(/\s+/g, "") }));
  const [arial, times] = [widthOf("Arial", solid), widthOf("Times New Roman", solid)];
  if (real && arial && times && (fits.has(name) || fits.size < MOST_FONTS)) {
    const seen = fits.get(name) ?? { own: 0, arial: 0, times: 0, letters: 0 };
    fits.set(name, {
      own: seen.own + real.solid / size,
      arial: seen.arial + arial,
      times: seen.times + times,
      letters: seen.letters + solid.reduce((n, p) => n + p.text.length, 0),
    });
  }
  return { name, pieces, own };
}

/** Cadre de Word : la même mesure. */
export function weighFrame(anchor: string, places: Places, fits: Fits): Weighed | null {
  const at = [...anchor.matchAll(/<wp:posOffset>(-?\d+)</g)].map((m) => Number(m[1]) / EMU);
  if (at.length !== 2 || anchor.includes(' rot="')) return null;
  const runs: Piece[] = [];
  let [name, half] = ["", ""];
  // Un texte en partie gras fait plusieurs morceaux d'un même cadre.
  for (const run of anchor.split("<w:rPr>").slice(1)) {
    const text = plainXml([...run.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1]).join(""));
    if (!text) continue;
    const [font, size] = [/\bw:ascii="([^"&]*)"/.exec(run)?.[1] ?? "", /<w:sz w:val="(\d+)"/.exec(run)?.[1] ?? ""];
    if (!font || !size || (runs.length && (font !== name || size !== half))) return null;
    [name, half] = [font, size];
    runs.push({ text, bold: /<w:b\/>/.test(run), italic: /<w:i\/>/.test(run) });
  }
  return weigh({ name, size: Number(half) / 2, x: at[0]!, y: at[1]!, runs }, places, fits);
}

/** Largeur habituelle d'une police dans celle d'Office qui la remplace ; indéfinie si l'on ne sait pas. */
function usualIn(font: string, seen: Seen | undefined): number | undefined {
  if (font === "Times New Roman") return seen?.times;
  return font === "Arial" || font === "Arial Narrow"
    ? (seen?.arial ?? 0) * (font === "Arial Narrow" ? NARROW : 1)
    : undefined;
}

/** Polices que celles d'Office remplacent lettre pour lettre. */
const SAME = /^(arial|helvetica(?!.?neue)|times|nimbus|liberation|texgyre)/i;
/**
 * PowerPoint ne sait pas resserrer les lettres elles-mêmes : l'espace entre elles, en fraction de leur taille, la même pour
 * toute la police, afin que le texte reste d'un seul tenant. 0 si la police a déjà sa largeur.
 */
export function spacingOf(name: string, fits: Fits): number {
  const seen = fits.get(name);
  const usual = usualIn(closest(name, fits) ?? fontOf(name).font, seen);
  if (!seen || !usual || SAME.test(name) || Math.abs(seen.own / usual - 1) < 0.01) return 0;
  return Math.max(-0.06, Math.min(0.06, (seen.own - usual) / seen.letters));
}

/** Échelle des lettres d'un cadre, en pour cent ; 100 si le texte a déjà sa largeur ou si l'on ne sait pas. */
export function scaleOf({ name, pieces, own }: Weighed, fits: Fits): number {
  const font = closest(name, fits) ?? fontOf(name).font;
  const ours = widthOf(font, pieces);
  if (!ours) return 100;
  const seen = fits.get(name);
  const usual = usualIn(font, seen);
  // Cadre introuvable dans la page : l'écart habituel de sa police.
  const ratio = own ? own / ours : seen && usual ? seen.own / usual : 1;
  // Un écart de 3 % ne se voit pas ; au-delà d'un tiers, c'est la mesure qui se trompe.
  return Math.abs(ratio - 1) < 0.03 || ratio < 0.65 || ratio > 1.35 ? 100 : Math.round(ratio * 100);
}

/** Cadre dont les lettres sont resserrées ou élargies. */
export function scaled(anchor: string, percent: number): string {
  if (percent === 100 || /<w:w /.test(anchor)) return anchor;
  let out = "";
  let from = 0;
  for (const r of balises(anchor, "w:rPr")) {
    if (!r.contenu?.includes("<w:rFonts")) continue;
    const end = r.fin - "</w:rPr>".length;
    out += `${anchor.slice(from, end)}<w:w w:val="${percent}"/>`;
    from = end;
  }
  return out + anchor.slice(from);
}
