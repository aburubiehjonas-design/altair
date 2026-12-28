/**
 * AltairPDF, « PDF en Word » : une page du PDF remise en paragraphes, tableaux et images (chantier 20, tour 10). Règles pures.
 *
 * L'ordre de lecture et les blocs viennent de Poppler (`-bbox-layout`), les tableaux des traits dessinés (`ruled.ts`) ou de
 * l'alignement des mots (`tables.ts`), la police et la couleur de `pdftohtml`. Aucun mot n'est jamais laissé de côté.
 */
import type { Raster } from "./page-raster";
import { readablePlaces } from "./right-to-left";
import { numeric, toRows, type Grid, type GridRow, type PlacedWord, type Row } from "./rows";
import { linkedWords, type PageLink } from "./page-links";
import { plainXml } from "./parse";
import type { Panel } from "./drawings";
import { findRules, ruledTables, type Rule, type Rules } from "./ruled";
import { columnOf, columnsOf, rowGroups } from "./tables";
import type { Align, Item, Para, Picture, Run, Table, TableCell } from "./docx";

export type Style = Omit<Run, "text">;
export type StyledZone = { x0: number; y0: number; x1: number; y1: number; style: Style };
export type PlacedImage = {
  x: number;
  y: number;
  w: number;
  h: number;
  bytes: Uint8Array;
  ext: Picture["ext"];
  alt?: string;
};
export type WordPage = {
  /** Ombres de textes, dessinées en images : ni image ni dessin à reprendre. */
  shadows?: { x0: number; y0: number; x1: number; y1: number }[];
  w: number;
  h: number;
  blocks: PlacedWord[][][];
  zones: StyledZone[];
  images: PlacedImage[];
  panels?: Panel[];
  /** Page lue par OCR. */
  scan?: boolean;
  marks?: Marks;
  /** Liens lus dans le PDF ; sans eux, ceux de Poppler, un seul par ligne. */
  links?: PageLink[];
};
/** Mots soulignés ou barrés. */
type Marks = Map<PlacedWord, "under" | "strike">;

const attr = (s: string, k: string) => Number(new RegExp(`\\b${k}="(-?[\\d.]+)"`).exec(s)?.[1] ?? NaN);

/** Pages de `pdftotext -bbox-layout` : blocs, lignes et mots, dans l'ordre de lecture. */
export function parseLayout(html: string): { w: number; h: number; blocks: PlacedWord[][][] }[] {
  return html
    .split("<page ")
    .slice(1)
    .map((page) => ({
      w: attr(page, "width"),
      h: attr(page, "height"),
      blocks: page
        .split("<block ")
        .slice(1)
        .map((b) =>
          b
            .split("<line ")
            .slice(1)
            .map((l) =>
              readablePlaces(
                [...l.matchAll(/<word ([^>]*)>([^<]*)<\/word>/g)].map((m) => ({
                  x0: attr(m[1]!, "xMin"),
                  y0: attr(m[1]!, "yMin"),
                  x1: attr(m[1]!, "xMax"),
                  y1: attr(m[1]!, "yMax"),
                  text: plainXml(m[2]!),
                })),
              ),
            )
            .filter((l) => l.length),
        )
        .filter((b) => b.length),
    }));
}

const FAMILIES: [RegExp, string][] = [
  [/^(arial|helvetica|nimbussans|liberationsans(?!narrow))/, "Arial"],
  [/^(times|nimbusroman|liberationserif)/, "Times New Roman"],
  [/^(courier|nimbusmono|liberationmono)/, "Courier New"],
  [/^(calibri|carlito)/, "Calibri"],
  [/^(cambria|caladea)/, "Cambria"],
  [/^opensymbol/, "OpenSymbol"],
  [/^freeserif/, "FreeSerif"],
  [/^freesans/, "FreeSans"],
  [/^freemono/, "FreeMono"],
];

/** Nom de police d'un PDF (« ABCDEF+OpenSans-BoldItalic ») → police Word, gras et italique. */
export function fontOf(name: string): { font: string; bold: boolean; italic: boolean } {
  const base = name.replace(/^[A-Z]{6}\+/, "");
  const family = base.split(/[-,]/)[0]!.replace(/(PSMT|PS|MT)$/, "");
  const known = FAMILIES.find(([re]) => re.test(family.toLowerCase().replace(/\s/g, "")))?.[1];
  const bare = family.replace(/(Semi|Extra|Ultra)?(Bold|Black|Heavy|Italic|Oblique|Regular|Light|Medium)+$/, "");
  return {
    font:
      known ??
      ((bare || family)
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/^Deja Vu/, "DejaVu")
        .trim() ||
        "Arial"),
    bold: /bold|black|heavy/i.test(base),
    italic: /italic|oblique/i.test(base),
  };
}

/**
 * Pages de `pdftohtml -xml` : style de chaque morceau de texte, en points.
 * `fonts` : polices déjà déclarées, quand les pages sont lues une à une (chaque police n'est décrite qu'à sa première page).
 */
export function parseStyles(xml: string, zoom: number, fonts = new Map<string, Style>()): StyledZone[][] {
  return xml
    .split("<page ")
    .slice(1)
    .map((page) => {
      for (const m of page.matchAll(/<fontspec id="(\d+)" size="(-?[\d.]+)" family="([^"]*)" color="#([0-9a-f]{6})"/gi))
        fonts.set(m[1]!, { ...fontOf(plainXml(m[3]!)), size: Number(m[2]) / zoom, color: m[4]!.toLowerCase() });
      const box = (s: string) => {
        const [x, y, w, h] = ["left", "top", "width", "height"].map((k) => attr(s, k) / zoom) as [
          number,
          number,
          number,
          number,
        ];
        return { x, y, w, h };
      };
      const zones: StyledZone[] = [];
      for (const m of page.matchAll(/<text ([^>]*)>(.*?)<\/text>/gs)) {
        const style = fonts.get(/font="(\d+)"/.exec(m[1]!)?.[1] ?? "");
        if (!style) continue;
        const { x, y, w, h } = box(m[1]!);
        const link = /<a href="([^"]*)"/.exec(m[2]!)?.[1];
        zones.push({ x0: x, y0: y, x1: x + w, y1: y + h, style: link ? { ...style, link: plainXml(link) } : style });
      }
      return zones;
    });
}

const cx = (b: { x0: number; x1: number }) => (b.x0 + b.x1) / 2;
const cy = (b: { y0: number; y1: number }) => (b.y0 + b.y1) / 2;
type Box = { x0: number; y0: number; x1: number; y1: number };
export const boxOf = (words: PlacedWord[]) => ({
  x0: Math.min(...words.map((w) => w.x0)),
  y0: Math.min(...words.map((w) => w.y0)),
  x1: Math.max(...words.map((w) => w.x1)),
  y1: Math.max(...words.map((w) => w.y1)),
});
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Débuts et fins de mots composés : le trait d'union en fin de ligne est alors gardé. */
const COMPOUND_START =
  /(^|[^\p{L}])(sous|sur|peut|rendez|vis|non|mi|demi|semi|ex|vice|après|avant|contre|celui|celle|ceux|celles|moi|toi|lui|elle|eux|nous|vous|grand|petit|haut|bas|bien|chef|porte|tout|self|e|two|three|four|five|seven|eight|nine|well|half|high|state|user)-$/iu;
const COMPOUND_END =
  /^(là|ci|même|mêmes|il|ils|elle|elles|on|vous|nous|je|tu|le|la|les|y|en|moi|toi|dessus|dessous|vous)\b/iu;

/** Deux bouts de ligne à la suite : une espace, rien après un trait d'union, et le mot coupé recollé. */
export function joinLines(before: string, after: string): { before: string; glue: string } {
  if (!/\p{L}-$/u.test(before)) return { before, glue: " " };
  if (!/^\p{Ll}/u.test(after) || COMPOUND_START.test(before) || COMPOUND_END.test(after)) return { before, glue: "" };
  return { before: before.slice(0, -1), glue: "" };
}

const sameStyle = (a: Style, b: Style) =>
  a.font === b.font &&
  a.size === b.size &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.color === b.color &&
  a.link === b.link &&
  a.mark === b.mark &&
  a.lift === b.lift &&
  a.back === b.back;

/** Couleur dominante d'une zone de la page, null si elle est blanche ou presque. */
function shadeOf(
  page: Raster | undefined,
  scale: number,
  b: { x0: number; y0: number; x1: number; y1: number },
  scan = false,
) {
  if (!page || page.per !== 3) return null;
  const count = new Map<number, number>();
  const [x0, x1] = [Math.max(0, Math.ceil(b.x0 * scale)), Math.min(page.width - 1, Math.floor(b.x1 * scale))];
  const [y0, y1] = [Math.max(0, Math.ceil(b.y0 * scale)), Math.min(page.height - 1, Math.floor(b.y1 * scale))];
  let total = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x += 2) {
      const i = (y * page.width + x) * 3;
      let c = (page.data[i]! << 16) | (page.data[i + 1]! << 8) | page.data[i + 2]!;
      // Le papier d'un scan n'est jamais uni : teintes regroupées seize par seize.
      if (scan) c = (c & 0xf0f0f0) | 0x080808;
      count.set(c, (count.get(c) ?? 0) + 1);
      total++;
    }
  const [color, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? [0xffffff, 0];
  const light = Math.min(color >> 16, (color >> 8) & 255, color & 255);
  return n > total * 0.4 && light < (scan ? 200 : 250) ? color.toString(16).padStart(6, "0") : null;
}

/** Couleur du papier d'une page rendue en petit ; null si elle est blanche ou sans couleur dominante. Règle pure. */
export const paperOf = (page: Raster | undefined) =>
  page ? shadeOf(page, 1, { x0: 0, y0: 0, x1: page.width, y1: page.height }) : null;

/** Part d'un trait qui peut manquer : un navigateur interrompt le soulignement autour d'un « p » ou d'un « g ». */
const MOST_HOLES = 0.2;
/**
 * Le trait `r` se voit d'un bout à l'autre sur `image`, la page rendue SANS son texte : la barre d'un « 4 » ou le bas de
 * « 000 » passeraient sinon pour un trait, et un prix juste sortirait barré.
 */
export function solidLine(image: Raster, scale: number, r: Rule): boolean {
  const y = Math.round(r.at * scale);
  const [x0, x1] = [Math.ceil(r.from * scale) + 1, Math.floor(r.to * scale) - 1];
  if (y < 3 || y > image.height - 4 || x0 < 0 || x1 >= image.width || x1 < x0) return false;
  const at = (x: number, line: number) => image.data[(line * image.width + x) * image.per + (image.per === 3 ? 1 : 0)]!;
  let holes = 0;
  for (let x = x0; x <= x1; x++) {
    const paper = Math.max(at(x, y - 3), at(x, y + 3));
    if (Math.min(at(x, y - 1), at(x, y), at(x, y + 1)) > paper - 40) holes++;
  }
  return holes <= (x1 - x0) * MOST_HOLES;
}

/** Traits couchés d'une page large de `w` et haute de `h`, rendue SANS son texte : même courts, ce sont de vrais traits. */
export function bareLines(image: Raster, w: number, h: number): Rule[] {
  const { across, down } = findRules(image, 3);
  // Page fabriquée, couverte de traits : aucun mot n'y est souligné.
  if (across.length * down.length > MOST_PAIRS) return [];
  const posts = down.map((r) => ({ at: r.at * w, from: r.from * h, to: r.to * h }));
  // Le bord d'une case touche un trait debout : ce n'est pas un soulignement, même s'il a la largeur du titre (CA20-95).
  const framed = (r: Rule) =>
    posts.some((d) => d.at > r.from - 2 && d.at < r.to + 2 && r.at > d.from - 2 && r.at < d.to + 2);
  const lines = across
    .map((r) => ({ at: r.at * h, from: r.from * w, to: r.to * w }))
    .filter((r) => solidLine(image, image.width / w, r) && !framed(r))
    .sort((a, b) => a.from - b.from);
  // Un navigateur coupe le soulignement autour des jambages (« prévenir ») : ses morceaux n'en font qu'un.
  const out: Rule[] = [];
  for (const r of lines) {
    const same = out.find((o) => Math.abs(o.at - r.at) < 1 && r.from - o.to < 8);
    if (same) same.to = Math.max(same.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

/**
 * Les lettres sont-elles encore là sur la page rendue sans son texte ? Sur un scan déjà lu ou un texte tracé en dessins, une
 * barre de lettre passerait pour un trait : aucun mot n'y est souligné ni barré.
 */
export function lettersDrawn(image: Raster, w: number, words: PlacedWord[]): boolean {
  const scale = image.width / w;
  const step = Math.max(1, Math.ceil(words.length / 200));
  let [seen, inked] = [0, 0];
  for (let n = 0; n < words.length; n += step) {
    const b = words[n]!;
    const [x0, x1] = [Math.max(0, Math.ceil(b.x0 * scale)), Math.min(image.width - 1, Math.floor(b.x1 * scale))];
    const [y0, y1] = [Math.max(0, Math.ceil(b.y0 * scale)), Math.min(image.height - 1, Math.floor(b.y1 * scale))];
    let rows = 0;
    for (let y = y0; y <= y1; y++) {
      let [low, high] = [255, 0];
      for (let x = x0; x <= x1; x++) {
        const v = image.data[(y * image.width + x) * image.per + (image.per === 3 ? 1 : 0)]!;
        if (v < low) low = v;
        if (v > high) high = v;
      }
      if (high - low > 60) rows++;
    }
    seen++;
    // Un trait tient sur deux ou trois lignes de points ; des lettres en occupent la moitié de leur hauteur.
    if (rows > 3 && rows > 0.35 * (y1 - y0)) inked++;
  }
  return inked > 0.5 * seen;
}

/** Lignes tirées sous des mots (soulignés) ou à travers (barrés) : elles commencent et finissent avec eux. */
export function markedWords(words: PlacedWord[], lines: Rule[]) {
  const out: Marks = new Map();
  for (const r of lines) {
    const on = words.filter((w) => {
      const h = w.y1 - w.y0;
      const share = (Math.min(w.x1, r.to) - Math.max(w.x0, r.from)) / Math.max(1, w.x1 - w.x0);
      return share > 0.7 && r.at > w.y0 + 0.4 * h && r.at < w.y1 + 0.1 * h;
    });
    if (!on.length) continue;
    const b = boxOf(on);
    if (Math.abs(b.x0 - r.from) > 4 || Math.abs(b.x1 - r.to) > 4) continue;
    for (const w of on) {
      const depth = (r.at - w.y0) / (w.y1 - w.y0);
      if (depth < 0.72) out.set(w, "strike");
      else if (depth > 0.78 && !out.has(w)) out.set(w, "under");
    }
  }
  return out;
}

/** Petit signe collé à un mot, plus haut (m², 1er, appel de note) ou plus bas (H₂O) ; null pour un mot ordinaire. */
function liftOf(w: PlacedWord, beside: PlacedWord | undefined): "up" | "down" | null {
  if (!beside) return null;
  const [h, tall] = [w.y1 - w.y0, beside.y1 - beside.y0];
  const gap = w.x0 >= beside.x0 ? w.x0 - beside.x1 : beside.x0 - w.x1;
  if (h > 0.9 * tall || h < 0.3 * tall || Math.abs(gap) > 0.12 * tall || w.text.length > 4) return null;
  const off = (cy(w) - cy(beside)) / tall;
  if (Math.abs(off) > 0.6) return null;
  // Un navigateur ne rapetisse que d'un sixième : le signe doit alors être franchement plus haut ou plus bas.
  const least = h > 0.75 * tall ? 0.12 : 0.08;
  return off < -least ? "up" : off > least ? "down" : null;
}

/** Comparaisons au plus pour les exposants d'une page : au-delà, elle est fabriquée, et ses signes restent où ils sont. */
const MOST_PAIRS = 5_000_000;

/**
 * Comparaisons et points d'image au plus pour poser une page : une page ordinaire en demande cent fois moins. Une page
 * fabriquée (des milliers de morceaux mêlés) garde son texte, sans la mise en page fine, au lieu d'arrêter le site (C13-235).
 */
const MOST_STEPS = 30_000_000;
const stepsOf = (max: number) => {
  let left = max;
  return (n: number) => (left -= n) >= 0;
};

/** Mot qui finit juste avant chaque exposant ou indice, même rangé dans une autre ligne ou une autre case. */
function basesOf(words: PlacedWord[]): Map<PlacedWord, PlacedWord> {
  const STEP = 4;
  const ends = new Map<number, PlacedWord[]>();
  for (const w of words) {
    const at = Math.floor(w.x1 / STEP);
    const here = ends.get(at);
    if (here) here.push(w);
    else ends.set(at, [w]);
  }
  const out = new Map<PlacedWord, PlacedWord>();
  let pairs = 0;
  for (const w of words) {
    if (w.text.length > 4) continue;
    const at = Math.floor(w.x0 / STEP);
    for (const near of [at - 1, at, at + 1]) {
      pairs += ends.get(near)?.length ?? 0;
      if (pairs > MOST_PAIRS) return new Map();
      const base = ends.get(near)?.find((o) => o !== w && o.x0 < w.x0 && liftOf(w, o));
      if (base) out.set(w, base);
    }
  }
  return out;
}

/**
 * Exposants et indices posés à la hauteur de leur mot, et remis après lui quand Poppler les a rangés dans une ligne à part ;
 * la suite de la phrase, coupée au même endroit, revient avec eux. Sans cela, « 45 m² et la hotte » donnait trois morceaux
 * de texte, et le « 2 » tout seul.
 */
export function gatherSigns(blocks: PlacedWord[][][]): PlacedWord[][][] {
  const lines = blocks.flat();
  const bases = basesOf(lines.flat());
  if (!bases.size) return blocks;
  const lifts = [...bases].map(([w, base]) => [w, { lift: liftOf(w, base)!, base }] as const);
  const lineOf = new Map(lines.flatMap((l) => l.map((w) => [w, l] as const)));
  const move = (words: PlacedWord[], to: PlacedWord[], at: number) => {
    to.splice(at, 0, ...words);
    for (const w of words) lineOf.set(w, to);
    words.length = 0;
  };
  const alone = lines.filter((l) => l.every((w) => bases.has(w))).sort((a, b) => a[0]!.x0 - b[0]!.x0);
  const dense = alone.reduce((n, l) => n + l.length, 0) * lineOf.size > MOST_PAIRS * 4;
  for (const signs of dense ? [] : alone)
    for (const w of [...signs]) {
      const base = bases.get(w)!;
      const line = lineOf.get(base)!;
      if (line === signs) continue;
      signs.splice(signs.indexOf(w), 1);
      const at = line.indexOf(base) + 1;
      move([w], line, at);
      if (at + 1 < line.length) continue;
      const tall = base.y1 - base.y0;
      const follows = (l: PlacedWord[]) => {
        const gap = l.length && l !== line ? l[0]!.x0 - w.x1 : Infinity;
        return gap > -1 && gap < 0.6 * tall && Math.abs(cy(l[0]!) - cy(base)) < 0.2 * tall;
      };
      const next = lines.find(follows);
      if (next) move(next, line, line.length);
    }
  for (const [w, sign] of lifts) Object.assign(w, { y0: sign.base.y0, y1: sign.base.y1, sign });
  return blocks.map((b) => b.filter((l) => l.length)).filter((b) => b.length);
}

/** Nombres suivis d'un exposant (« 24,91² ») : [collé, séparé]. Relu collé, « 24,912 » passerait pour un autre montant. */
export const signedNumbers = (words: PlacedWord[]): [string, string][] =>
  words.flatMap((w) =>
    w.sign && /\d$/.test(w.sign.base.text) && /^\d/.test(w.text)
      ? [[`${w.sign.base.text}${w.text}`, `${w.sign.base.text} ${w.text}`] as [string, string]]
      : [],
  );

/** Puce ou numéro de liste en tête d'un texte. */
export const startsList = (text: string) => PICTOS.test(text.split(" ")[0] ?? "");

const PICTOS = /^([•◦▪●○■□–—*·‣➢✓-]|\(?(\d{1,2}|[a-zA-Z])[.)])$/;

type Placed = { y0: number; y1: number; x0: number; x1: number; item: Item };

/** Ligne justifiée dont les mots sont très écartés : Poppler en fait autant de blocs, ou de lignes, que de mots. */
function wholeRows(blocks: PlacedWord[][][]): PlacedWord[][][] {
  const follows = (a: PlacedWord[], b: PlacedWord[]) => {
    const [l, n] = [a.at(-1)!, b[0]!];
    const tall = Math.min(l.y1 - l.y0, n.y1 - n.y0);
    return Math.abs(cy(l) - cy(n)) < 0.25 * tall && n.x0 > l.x1 - 1 && n.x0 - l.x1 < 1.8 * tall;
  };
  const out: PlacedWord[][][] = [];
  for (const block of blocks) {
    const lines: PlacedWord[][] = [];
    for (const l of block) {
      const last = lines.at(-1);
      if (!l.length) continue;
      if (last && follows(last, l)) last.push(...l);
      else lines.push([...l]);
    }
    const before = out.at(-1);
    if (lines.length === 1 && before?.length === 1 && follows(before[0]!, lines[0]!)) before[0]!.push(...lines[0]!);
    else if (lines.length) out.push(lines);
  }
  return out;
}

const textAt = (o: Placed) => (o.item.kind === "para" ? o.item.runs.map((r) => r.text).join("") : "");
/** Un paragraphe d'une seule ligne. */
const oneLine = (o: Placed) => o.item.kind === "para" && o.y1 - o.y0 < 1.6 * o.item.line;

/** Puce ou numéro écrits à part, devant leur texte : ils ouvrent le paragraphe, qui garde son retrait. */
function joinLabels(placed: Placed[], start: number): Placed[] {
  const out = new Set(placed);
  const spend = stepsOf(MOST_STEPS / 10);
  for (const label of placed) {
    if (label.item.kind !== "para" || !oneLine(label) || !/^\S{1,4}$/.test(textAt(label).trim())) continue;
    const tall = label.y1 - label.y0;
    if (!spend(placed.length)) break;
    let next: Placed | undefined;
    for (const o of placed) {
      if (o.x0 < label.x1 - 1 || (next && o.x0 >= next.x0)) continue;
      if (Math.abs(o.y0 - label.y0) < 0.6 * tall && o !== label && out.has(o)) next = o;
    }
    if (!next || next.item.kind !== "para" || next.x0 - label.x1 > 45 || textAt(next).length < 6) continue;
    if (Math.abs(next.item.first) > 2 || /\t/.test(textAt(next))) continue;
    const runs = label.item.runs.map((r, i, all) => (i === all.length - 1 ? { ...r, text: `${r.text.trim()}\t` } : r));
    next.item = {
      ...next.item,
      runs: [...runs, ...next.item.runs],
      align: next.item.align === "both" ? "both" : "left",
      left: Math.max(0, next.x0 - start),
      first: label.x0 - next.x0,
    };
    next.x0 = label.x0;
    next.y0 = Math.min(next.y0, label.y0);
    out.delete(label);
  }
  return [...out];
}

/** Ce qui se recouvre en largeur va dans la même colonne, de gauche à droite. */
function sideColumns(placed: Placed[]): { x0: number; x1: number; held: Placed[] }[] {
  const out: { x0: number; x1: number; held: Placed[] }[] = [];
  for (const o of [...placed].sort((a, b) => a.x0 - b.x0)) {
    const last = out.at(-1);
    if (last && o.x0 < last.x1 - 2) {
      last.held.push(o);
      last.x1 = Math.max(last.x1, o.x1);
    } else out.push({ x0: o.x0, x1: o.x1, held: [o] });
  }
  return out;
}

/** Colonnes au plus dans une même bande : au-delà, c'est un plan ou un semis d'étiquettes, laissé dans l'ordre de lecture. */
const MOST_COLUMNS = 6;
/** Éléments au plus dans une bande mise en colonnes, et dans la présentation simple : un logo et son titre, un pied. */
const MOST_BESIDE = 80;
const FEW_BESIDE = 6;

/**
 * Ce qui est écrit côte à côte y reste, dans un tableau sans trait qui va de `start` à `end` ; le reste se suit de haut en
 * bas. Sans cela, la colonne de droite se retrouvait sous celle de gauche, et la page débordait sur la suivante.
 */
export function sideBySide(placed: Placed[], start: number, end: number, most = MOST_BESIDE, depth = 0): Placed[] {
  const bands: Placed[][] = [];
  let low = -Infinity;
  for (const o of [...placed].sort((a, b) => a.y0 - b.y0)) {
    if (!bands.length || o.y0 >= low - Math.min(3, 0.25 * (o.y1 - o.y0))) bands.push([o]);
    else bands.at(-1)!.push(o);
    low = Math.max(low, o.y1);
  }
  const rank = new Map(placed.map((o, i) => [o, i]));
  const inOrder = (a: Placed, b: Placed) => rank.get(a)! - rank.get(b)!;
  return bands.flatMap((band) => {
    const columns = band.length > 1 && band.length <= most ? sideColumns(band) : [];
    // Trop mêlé pour des colonnes : l'ordre de lecture du PDF.
    if (columns.length < 2 || columns.length > MOST_COLUMNS) return [...band].sort(inOrder);
    const edges = [
      Math.min(start, columns[0]!.x0),
      ...columns.slice(1).map((c, i) => (columns[i]!.x1 + c.x0) / 2),
      Math.max(end, columns.at(-1)!.x1),
    ];
    const [y0, y1] = [Math.min(...band.map((o) => o.y0)), Math.max(...band.map((o) => o.y1))];
    const cells = columns.map((c, i): TableCell => {
      const [from, to] = [edges[i]!, edges[i + 1]!];
      c.held.sort(inOrder);
      const inner = depth ? c.held : sideBySide(c.held, from, to, most, depth + 1);
      let bottom = y0;
      const content = inner.map((o): Item => {
        const { item } = o;
        const spare = item.kind === "para" ? Math.max(0, item.line - (o.y1 - o.y0)) / 2 : 0;
        const before = Math.max(0, o.y0 - bottom - spare);
        bottom = Math.max(bottom, o.y1);
        // 1,5 point : la marge intérieure des cases.
        const [left, right] = [Math.max(0, o.x0 - from - 1.5), Math.max(0, to - o.x1 - 1.5)];
        if (item.kind === "table") return { ...item, before, left: Math.max(0, o.x0 - from) };
        if (item.kind === "image") return { ...item, before, align: "left", left };
        const body = left - Math.min(0, item.first);
        if (!oneLine(o)) {
          if (item.align === "both") return { ...item, before, left: body, right };
          if (item.align === "center")
            return { ...item, before, left: Math.max(0, left - 3), right: Math.max(0, right - 3) };
          if (item.align === "right") return { ...item, before, left: 0, right };
          return { ...item, before, left: body, right: 0 };
        }
        // Une date ou une adresse au bord droit y reste, même écrite dans une police un peu plus large.
        if (inner.length === 1 && i && right < left / 3)
          return { ...item, before, align: "right", left: 0, right, first: 0 };
        return { ...item, before, align: "left", left: body, right: -4 };
      });
      return { span: 1, down: null, content, shade: null };
    });
    const item: Table = {
      kind: "table",
      left: edges[0]! - start,
      cols: columns.map((_, i) => edges[i + 1]! - edges[i]!),
      rows: [{ height: y1 - y0, cells }],
      borders: false,
      before: 0,
    };
    return [{ x0: start, x1: end, y0, y1, item }];
  });
}

/** Une page en éléments Word, posés entre `left` et `right` (marges de la page). */
export function pageItems(
  page: WordPage,
  rules: Rules | undefined,
  raster: { image: Raster; scale: number; paper: string | null } | undefined,
  margin: { left: number; right: number; top: number },
  /** Présentation simple : les colonnes se suivent au lieu d'être côte à côte. */
  simple = false,
): Item[] {
  const most = simple ? FEW_BESIDE : MOST_BESIDE;
  const words = page.blocks.flat(2);
  const body = median(words.map((w) => w.y1 - w.y0));
  const fallback: Style = {
    font: "Arial",
    size: Math.max(6, body * 0.85),
    bold: false,
    italic: false,
    color: "000000",
  };
  const spend = stepsOf(MOST_STEPS / 5);
  // Rangées par hauteur : chaque mot ne regarde que ses voisines, et une page très dense garde toutes ses polices.
  const zones = page.zones.map((z, i) => ({ z, i, y: cy(z) })).sort((a, b) => a.y - b.y);
  const styleAt = (w: PlacedWord): Style => {
    const reach = (w.y1 - w.y0) * 0.8;
    let [low, high] = [0, zones.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (zones[mid]!.y < cy(w) - reach) low = mid + 1;
      else high = mid;
    }
    let best: (typeof zones)[number] | undefined;
    let far = Infinity;
    for (; low < zones.length && zones[low]!.y <= cy(w) + reach && spend(1); low++) {
      const o = zones[low]!;
      if (cx(w) < o.z.x0 - 2 || cx(w) > o.z.x1 + 2) continue;
      const d = Math.abs(o.y - cy(w));
      // À distance égale, la première écrite dans le document.
      if (d < reach && (d < far || (d === far && o.i < best!.i))) [best, far] = [o, d];
    }
    return best?.z.style ?? fallback;
  };
  const styles = new Map(words.map((w) => [w, styleAt(w)]));
  if (page.links) {
    const linked = linkedWords(page.links, words);
    for (const w of words) styles.set(w, { ...styles.get(w)!, link: linked.get(w) });
  }
  if (!page.scan) {
    for (const [w, mark] of page.marks ?? []) if (styles.has(w)) styles.set(w, { ...styles.get(w)!, mark });
    for (const w of words) {
      if (!w.sign) continue;
      const { size, mark } = styles.get(w.sign.base) ?? styles.get(w)!;
      // Word rapetisse lui-même le signe : il garde la taille du mot voisin.
      styles.set(w, { ...styles.get(w)!, size, lift: w.sign.lift, ...(mark ? { mark } : {}) });
    }
  }
  // Des milliers de textes grands comme la page feraient relire l'image entière à chacun : huit fois la page au plus.
  const area = raster ? raster.image.width * raster.image.height : 0;
  const look = stepsOf(Math.max(MOST_STEPS / 2, 8 * area));
  const mayLook = (b: Box) => {
    if (!raster) return false;
    const across = Math.min(raster.image.width, Math.max(0, b.x1 - b.x0) * raster.scale + 1);
    return look(across * Math.min(raster.image.height, Math.max(0, b.y1 - b.y0) * raster.scale + 1));
  };
  const shade = (b: Box) => {
    if (!mayLook(b)) return null;
    const color = shadeOf(raster?.image, raster?.scale ?? 1, b, page.scan);
    return color === raster?.paper ? null : color;
  };
  if (raster && !page.scan) {
    // Mots surlignés : la couleur derrière chacun, gardée à la fin seulement si ce n'est pas celle de tout le paragraphe.
    const compare = stepsOf(MOST_STEPS);
    for (const w of words) {
      if (!compare(page.images.length)) break;
      if (page.images.some((m) => cx(w) > m.x && cx(w) < m.x + m.w && cy(w) > m.y && cy(w) < m.y + m.h)) continue;
      const back = shade(w);
      // Un surlignage déborde au-dessus des lettres ; l'encre d'une grosse lettre étroite, non.
      if (back && back === shade({ ...w, y1: w.y0 + 0.12 * (w.y1 - w.y0) })) styles.set(w, { ...styles.get(w)!, back });
    }
    // Texte clair écrit sur une image : l'image est reprise sans lui, et il serait illisible sur le blanc de la page.
    const paper = parseInt(raster.paper ?? "ffffff", 16);
    for (const w of words) {
      const style = styles.get(w)!;
      if (alike(parseInt(style.color, 16), paper) && mayLook(w) && onPicture(raster.image, raster.scale, w, paper))
        styles.set(w, { ...style, pale: true });
    }
  }
  const usual = median(words.map((w) => styles.get(w)!.size));

  /** Mot posé sur le papier : le reste de sa ligne peut être surligné, pas lui. */
  const onPaper = (w: PlacedWord) =>
    !!raster &&
    !shade(w) &&
    mayLook(w) &&
    !onPicture(raster.image, raster.scale, w, parseInt(raster.paper ?? "ffffff", 16));

  const runsOf = (lines: PlacedWord[][]): Run[] => {
    const runs: Run[] = [];
    const add = (text: string, style: Style) => {
      const last = runs.at(-1);
      if (last && sameStyle(last, style)) last.text += text;
      else runs.push({ ...style, text });
    };
    lines.forEach((line, li) =>
      line.forEach((w, wi) => {
        const last = runs.at(-1);
        let glue = "";
        // Changement de taille ou de police au milieu d'un mot : rien ne sépare « m » de « 2 » dans « m² ».
        // Chiffres posés un par un : leurs places se recouvrent même un peu (« 12,9 »).
        const gap = wi && !page.scan ? (w.x0 - line[wi - 1]!.x1) / (w.y1 - w.y0) : 1;
        const near = gap < 0.06 && gap > -0.8;
        if (last && wi) glue = near ? "" : " ";
        else if (last && li) {
          const j = joinLines(last.text, w.text);
          [last.text, glue] = [j.before, j.glue];
        }
        const style = styles.get(w)!;
        // L'espace après un mot souligné, barré ou en exposant ne l'est pas.
        const outside =
          glue &&
          ((last?.mark && last.mark !== style.mark) ||
            (last?.lift && !style.lift) ||
            (last?.back && last.back !== style.back));
        if (glue && last && !outside) last.text += glue;
        add(outside ? glue + w.text : w.text, style);
      }),
    );
    return runs;
  };

  /** Un paragraphe posé dans une colonne qui va de `from` à `to`. */
  const paragraph = (lines: PlacedWord[][], from: number, to: number, inTable: boolean): Para => {
    const boxes = lines.map(boxOf);
    const all = boxOf(lines.flat());
    const tall = Math.max(...boxes.map((b) => b.y1 - b.y0));
    const pitch = boxes.length > 1 ? median(boxes.slice(1).map((b, i) => b.y0 - boxes[i]!.y0)) : tall;
    const near = (values: number[]) => Math.max(...values) - Math.min(...values) < 2.5;
    const [gapLeft, gapRight] = [all.x0 - from, to - all.x1];
    const rest = boxes.slice(0, -1);
    let align: Align = "left";
    if (boxes.length > 2 && near(rest.map((b) => b.x1)) && near(boxes.slice(1).map((b) => b.x0))) align = "both";
    else if (boxes.length > 1) {
      if (!near(boxes.map((b) => b.x0)))
        align = near(boxes.map((b) => b.x1)) ? "right" : near(boxes.map(cx)) ? "center" : "left";
    } else if (gapLeft > 6 && Math.abs(gapLeft - gapRight) < Math.max(4, (to - from) * 0.03)) align = "center";
    else if (gapLeft > 6 && gapRight < (inTable ? gapLeft / 2 : 4)) align = "right";
    const hang = boxes.length > 1 && align !== "center" && align !== "right" ? boxes[0]!.x0 - boxes[1]!.x0 : 0;
    const free = align === "center" || align === "right";
    const narrowed = align === "center" && boxes.length > 1 && !inTable;
    const text = lines.flat();
    const size = median(text.map((w) => styles.get(w)!.size));
    const bold = text.every((w) => styles.get(w)!.bold);
    const short = text.map((w) => w.text).join(" ").length < 120 && lines.length < 3;
    return {
      kind: "para",
      runs: runsOf(lines),
      align,
      line: Math.max(pitch, tall * 0.95),
      rows: lines.length,
      before: 0,
      // Centré sur plusieurs lignes : il garde sa largeur, à un rien près, et ses retours à la ligne.
      left: free ? (narrowed ? Math.max(0, gapLeft - 4) : 0) : Math.max(0, (boxes[1] ?? all).x0 - from),
      right: align === "both" ? Math.max(0, gapRight) : narrowed ? Math.max(0, gapRight - 4) : 0,
      first: Math.abs(hang) > 2 ? hang : 0,
      title:
        inTable || !short
          ? 0
          : size >= usual * 1.45
            ? 1
            : size >= usual * 1.18 && (bold || size >= usual * 1.3)
              ? 2
              : 0,
      shade: null,
    };
  };

  /** Pictogramme posé devant ou derrière une ligne : chaque ligne qui a le sien est un élément de liste. */
  const iconAt = (b: { y0: number; y1: number }) =>
    page.images.find((m) => m.h < 3 * (b.y1 - b.y0) && Math.abs(m.y + m.h / 2 - cy(b)) < 0.5 * (b.y1 - b.y0));
  /** Retours à la ligne voulus à coup sûr : le mot suivant tenait au bout de la ligne, et n'y est pas. */
  const early = (lines: PlacedWord[][], boxes: Box[]) => {
    const right = Math.max(...boxes.map((b) => b.x1));
    return lines.slice(1).filter(([next], i) => {
      const a = boxes[i]!;
      return right - a.x1 > next!.x1 - next!.x0 + 0.3 * (a.y1 - a.y0);
    }).length;
  };
  const reach = page.blocks.slice(0, 2000).flatMap((b) => (b[0]?.length ? [boxOf(b[0])] : []));
  /**
   * Adresse, titre sur plusieurs lignes : des lignes courtes, de longueurs inégales, alors que la place ne manquait pas.
   * Leurs retours à la ligne sont voulus. Ils le sont aussi quand un autre texte, parti du même bord, va bien plus loin.
   */
  const wanted = (lines: PlacedWord[][], boxes: Box[], limit: number) => {
    const [left, right] = [Math.min(...boxes.map((b) => b.x0)), Math.max(...boxes.map((b) => b.x1))];
    if (limit - right < 0.35 * (limit - left)) return false;
    if (early(lines, boxes) >= 0.5 * (boxes.length - 1)) return true;
    if (boxes.length > 6) return false;
    if (reach.some((b) => Math.abs(b.x0 - left) < 2 && b.x1 <= limit + 2 && b.x1 - right > 0.35 * (limit - left)))
      return true;
    const full = boxes.slice(0, -1).filter((b) => b.x1 - b.x0 > 0.88 * (right - left)).length;
    return full <= (boxes.length - 1) / 2;
  };
  /** Lignes d'un bloc réparties en paragraphes : puce, retrait, ligne courte, changement de taille ou saut plus grand. */
  const split = (lines: PlacedWord[][], limit = 0): PlacedWord[][][] => {
    if (lines.length < 2) return [lines];
    const boxes = lines.map(boxOf);
    // Lettres toutes de même largeur : du code, un ticket, où chaque ligne compte.
    const typed = lines.every((l) => l.every((w) => /courier|consol|mono|menlo/i.test(styles.get(w)!.font)));
    if ((typed && early(lines, boxes)) || (limit && wanted(lines, boxes, limit))) return lines.map((l) => [l]);
    const right = Math.max(...boxes.map((b) => b.x1));
    const width = right - Math.min(...boxes.map((b) => b.x0));
    const centered = Math.max(...boxes.map(cx)) - Math.min(...boxes.map(cx)) < 3 && width > 40;
    const pitch = median(boxes.slice(1).map((b, i) => b.y0 - boxes[i]!.y0));
    const out: PlacedWord[][][] = [[lines[0]!]];
    const isBold = (w: PlacedWord) => styles.get(w)!.bold;
    const allBold = (l: PlacedWord[]) => l.every(isBold);
    for (let i = 1; i < lines.length; i++) {
      const [a, b, line] = [boxes[i - 1]!, boxes[i]!, lines[i]!];
      const room = right - a.x1;
      const next = line[0]!.x1 - line[0]!.x0;
      const size = (l: PlacedWord[]) => median(l.map((w) => styles.get(w)!.size));
      const starts =
        PICTOS.test(line[0]!.text) ||
        (iconAt(b) && iconAt(b) !== iconAt(a)) ||
        (room > next + 0.06 * width && !centered) ||
        (b.x0 - a.x0 > 6 && !centered && !PICTOS.test(out.at(-1)![0]![0]!.text) && Math.abs(b.x1 - a.x1) > 2.5) ||
        Math.abs(size(line) - size(lines[i - 1]!)) > 1 ||
        // Nom d'un plat en gras, puis sa description.
        (allBold(line) !== allBold(lines[i - 1]!) && (allBold(line) || !line.some(isBold))) ||
        b.y0 - a.y0 > pitch * 1.35;
      if (starts) out.push([line]);
      else out.at(-1)!.push(line);
    }
    return out;
  };

  /** Alignement d'une colonne : le bord que partagent le plus de ses textes ; seul, un nombre va à droite. */
  const columnAlign = (cells: PlacedWord[][], from: number, to: number): Align => {
    const boxes = cells.flatMap((c) => toRows(c).map((l) => boxOf(l.cells.flatMap((x) => x.words))));
    if (boxes.length > 1) {
      const votes = (pick: (b: (typeof boxes)[number]) => number) => {
        const m = median(boxes.map(pick));
        return boxes.filter((b) => Math.abs(pick(b) - m) < 1.5).length;
      };
      const [l, c, e] = [votes((b) => b.x0), votes(cx), votes((b) => b.x1)];
      return l >= Math.max(c, e) ? "left" : e >= c ? "right" : "center";
    }
    const text = cells[0]?.map((w) => w.text).join(" ") ?? "";
    return numeric(text.replace(/[€%]/g, "")) && cx(boxes[0]!) > (from + to) / 2 ? "right" : "left";
  };
  /** Un intitulé centré au-dessus d'une colonne calée à gauche garde son propre alignement. */
  const cellAlign = (words: PlacedWord[], from: number, to: number, column: Align): Align => {
    if (!words.length || column === "center") return column;
    const b = boxOf(words);
    const [l, r] = [b.x0 - from, to - b.x1];
    return Math.min(l, r) > 5 && Math.abs(l - r) < 2 ? "center" : column;
  };
  const cellOf = (words: PlacedWord[], from: number, to: number, top: number, align: Align): Para[] => {
    if (!words.length) return [];
    let bottom = top;
    return split(toRows(words).map((l) => l.cells.flatMap((c) => c.words))).map((lines) => {
      const p = paragraph(lines, from, to, true);
      const box = boxOf(lines.flat());
      const before = Math.max(0, box.y0 - bottom);
      bottom = box.y1;
      // 1,5 point : la marge intérieure des cases.
      const left = align === "left" ? Math.max(0, box.x0 - from - 1.5) : 0;
      const right = align === "right" ? Math.max(0, to - box.x1 - 1.5) : 0;
      // Une ligne seule le reste : un rien de largeur en plus évite « 1 » puis « 234,50 » en dessous.
      const spare =
        lines.length === 1
          ? { left: align === "right" ? -4 : left, right: align === "left" ? -4 : right }
          : { left, right };
      return { ...p, align, first: 0, before, ...spare };
    });
  };
  /** Texte plus haut que sa ligne de tableau : ses espaces, puis son interligne se resserrent, la ligne ne grandit pas. */
  const fitted = (content: Para[], height: number): Para[] => {
    const rows = (p: Para) => Math.max(1, p.rows ?? 1);
    const tall = content.reduce((n, p) => n + p.line * rows(p), 0);
    const spaces = content.reduce((n, p) => n + p.before, 0);
    if (tall + spaces <= height || !content.length) return content;
    const [air, tight] = [spaces ? Math.max(0, height - tall) / spaces : 0, Math.min(1, height / tall)];
    return content.map((p) => {
      const least = Math.max(...p.runs.map((x) => x.size));
      return { ...p, before: p.before * Math.min(1, air), line: Math.min(p.line, Math.max(p.line * tight, least)) };
    });
  };
  const tableOf = (g: Grid, borders: boolean): Table => {
    // Trait doublé : la bande vide entre les deux n'est pas une ligne.
    const lines = g.rows.filter((x, i) => {
      const goesOn = (col: number) => g.rows[i + 1]?.cells.find((n) => n.col === col)?.start === false;
      return x.y1 - x.y0 > body * 0.5 || x.cells.some((c) => c.words.length || (c.start && goesOn(c.col)));
    });
    const continues = (r: number, col: number) => {
      const next = lines[r + 1]?.cells.find((c) => c.col === col);
      return !!next && !next.start;
    };
    const aligns = g.xs.slice(1).map((to, col) => {
      const own = g.rows.flatMap((x) => x.cells).filter((c) => c.col === col && c.span === 1 && c.words.length);
      return own.length
        ? columnAlign(
            own.map((c) => c.words),
            g.xs[col]!,
            to,
          )
        : "left";
    });
    const rows = lines.map((row: GridRow, r) => ({
      // Word ajoute l'épaisseur du trait à la hauteur de la ligne.
      height: Math.max(4, row.y1 - row.y0 - (borders ? 0.5 : 0)),
      cells: row.cells.map((c): TableCell => {
        const [x0, x1] = [g.xs[c.col]!, g.xs[c.col + c.span]!];
        const column = c.span === 1 ? aligns[c.col]! : c.words.length ? columnAlign([c.words], x0, x1) : "left";
        const align = borders ? cellAlign(c.words, x0, x1, column) : column;
        const down = !c.start ? "more" : continues(r, c.col) ? "start" : null;
        return {
          span: c.span,
          down,
          content: down
            ? cellOf(c.words, x0, x1, row.y0, align)
            : fitted(cellOf(c.words, x0, x1, row.y0, align), row.y1 - row.y0 - 0.5),
          shade: shade({ x0: x0 + 1, y0: row.y0 + 1, x1: x1 - 1, y1: row.y1 - 1 }),
        };
      }),
    }));
    const left = Math.max(0, g.xs[0]! - margin.left);
    return { kind: "table", left, cols: g.xs.slice(1).map((x, i) => x - g.xs[i]!), rows, borders, before: 0 };
  };

  const grids = (rules ? ruledTables(words, rules) : []).map((g) => ({ g: narrow(g), borders: true }));
  const taken = new Set(grids.flatMap(({ g }) => [...g.words]));
  grids.push(
    ...looseTables(
      words.filter((w) => !taken.has(w)),
      page.w - margin.right,
    ).map((g) => ({ g: narrow(g), borders: false })),
  );
  for (const { g } of grids) for (const w of g.words) taken.add(w);

  let placed: Placed[] = [];
  const frames = page.blocks.map((o) => boxOf(o.flat()));
  const beyond = stepsOf(MOST_STEPS / 4);
  for (const block of wholeRows(page.blocks)) {
    const lines = block.map((l) => l.filter((w) => !taken.has(w))).filter((l) => l.length);
    if (!lines.length) continue;
    // Colonne de journal : le texte reprend toute la largeur, ses retraits ne sont pas ceux de la page.
    const at = boxOf(lines.flat());
    const others = beyond(frames.length) ? frames : [];
    const beside = others.some(
      (b) =>
        Math.min(b.y1, at.y1) - Math.max(b.y0, at.y0) > 0.5 * Math.min(b.y1 - b.y0, at.y1 - at.y0) &&
        (b.x0 > at.x1 || b.x1 < at.x0),
    );
    const across = others.flatMap((b) => (b.x0 > at.x1 && b.y1 > at.y0 && b.y0 < at.y1 ? [b.x0] : []));
    for (const p of split(lines, Math.min(page.w - margin.right, ...across))) {
      const box = boxOf(p.flat());
      const marked = p.flat().some((w) => styles.get(w)!.back) && p.flat().some(onPaper);
      const [from, to] = beside ? [at.x0, at.x1] : [margin.left, page.w - margin.right];
      placed.push({ ...box, item: { ...paragraph(p, from, to, false), shade: marked ? null : shade(box) } });
    }
  }
  const insert = (p: Placed) => {
    const i = placed.findIndex((o) => cy(o) > p.y0 && o.y0 >= p.y0 - 2);
    placed.splice(i < 0 ? placed.length : i, 0, p);
  };
  for (const { g, borders } of grids)
    insert({ x0: g.xs[0]!, x1: g.xs.at(-1)!, y0: g.y0, y1: g.y1, item: tableOf(g, borders) });
  for (const m of page.images) {
    const room = page.w - margin.left - margin.right;
    const fit = Math.min(1, room / m.w, (page.h * 0.95 - margin.top) / m.h);
    const [l, r] = [m.x - margin.left, page.w - margin.right - m.x - m.w];
    const align: Align = Math.abs(l - r) < room * 0.05 ? "center" : r < l / 3 ? "right" : "left";
    const item: Picture = {
      kind: "image",
      bytes: m.bytes,
      alt: m.alt,
      ext: m.ext,
      w: m.w * fit,
      h: m.h * fit,
      align,
      left: align === "left" && fit === 1 ? Math.max(0, l) : 0,
      before: 0,
    };
    insert({ x0: m.x, x1: m.x + m.w, y0: m.y, y1: m.y + m.h, item });
  }
  placed = joinLabels(placed, margin.left);
  for (const f of page.panels ?? []) {
    const inside = placed.filter((o) => cx(o) > f.x0 && cx(o) < f.x1 && cy(o) > f.y0 && cy(o) < f.y1);
    // Un tableau plus large que le cadre n'est pas dedans : il y serait coupé.
    if (inside.some((o) => o.item.kind === "table" && (o.x0 < f.x0 - 6 || o.x1 > f.x1 + 6))) continue;
    const held = sideBySide(inside, f.x0, f.x1, most, 1);
    const lone = held.every(
      (o, i) => !(o.item.kind === "table" && o.item.borders) && (!i || o.y0 > held[i - 1]!.y1 - 3),
    );
    const only = held.length === 1 ? held[0]!.item : null;
    if (only?.kind === "table" && !only.borders && only.rows.length === 1 && f.shade) {
      // Logo et titre côte à côte sur un bandeau.
      const [row, top] = [only.rows[0]!, held[0]!.y0 - f.y0];
      row.height = f.y1 - f.y0;
      row.cells = row.cells.map((c) => ({
        ...c,
        shade: f.shade,
        content: c.content.map((x, i) => ({
          ...x,
          before: i ? x.before : x.before + top,
          ...(x.kind === "para" ? { shade: null } : {}),
        })),
      }));
      const whole = held[0]!;
      if (!inside.includes(whole)) only.left = Math.max(0, f.x0 - margin.left);
      placed.splice(placed.indexOf(inside[0]!), 0, { ...whole, y0: f.y0, y1: f.y1 });
      placed = placed.filter((o) => !inside.includes(o));
      continue;
    }
    // Le cadre de toute une page, ou d'un tableau, n'est pas un encadré.
    if (!held.length || !lone || f.y1 - f.y0 > page.h * 0.6) continue;
    let low = f.y0;
    const content = held.map((o) => {
      const { item } = o;
      const spare = item.kind === "para" ? Math.max(0, item.line - (o.y1 - o.y0)) / 2 : 0;
      const before = Math.max(0, o.y0 - low - spare);
      low = o.y1;
      if (item.kind === "table") return { ...item, before, left: Math.max(0, o.x0 - f.x0) };
      const [left, right] =
        item.align === "center" ? [0, 0] : [Math.max(0, o.x0 - f.x0 - 1.5), Math.max(0, f.x1 - o.x1 - 1.5)];
      if (item.kind === "image") return { ...item, before, left: item.align === "left" ? left : 0 };
      const first = Math.min(0, item.first);
      return {
        ...item,
        ...{ before, first, shade: null, left: left - first },
        right: item.align === "both" || item.align === "right" ? right : 0,
      };
    });
    placed.splice(placed.indexOf(inside[0]!), 0, {
      ...f,
      item: {
        kind: "table",
        left: Math.max(0, f.x0 - margin.left),
        cols: [f.x1 - f.x0],
        rows: [{ height: f.y1 - f.y0, cells: [{ span: 1, down: null, content, shade: f.shade }] }],
        borders: f.framed,
        before: 0,
      },
    });
    placed = placed.filter((o) => !inside.includes(o));
  }
  placed = sideBySide(placed, margin.left, page.w - margin.right, most);
  // L'espace d'origine entre deux éléments, sauf quand la lecture remonte (colonne suivante).
  let bottom = margin.top;
  for (const p of placed) {
    const gap = p.y0 - bottom;
    const spare = p.item.kind === "para" ? Math.max(0, p.item.line - (p.y1 - p.y0)) / 2 : 0;
    p.item.before = gap > 0 ? Math.max(0, gap - spare) : gap < -20 ? 8 : 0;
    bottom = p.y1;
  }
  const dark = !raster?.paper || brightness(parseInt(raster.paper, 16)) > 128;
  return placed.map((p) => readable(p.item, null, dark ? "000000" : "ffffff"));
}

const channels = (c: number) => [c >> 16, (c >> 8) & 255, c & 255] as const;
const brightness = (c: number) => {
  const [r, g, b] = channels(c);
  return 0.3 * r + 0.59 * g + 0.11 * b;
};
const alike = (a: number, b: number) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]!) < 40);

/** Le mot est écrit sur autre chose que le papier de la page. */
function onPicture(image: Raster, scale: number, b: Box, paper: number): boolean {
  if (image.per !== 3) return false;
  let [own, all] = [0, 0];
  for (let y = Math.max(0, Math.floor(b.y0 * scale)); y <= Math.min(image.height - 1, b.y1 * scale); y++)
    for (let x = Math.max(0, Math.floor(b.x0 * scale)); x <= Math.min(image.width - 1, b.x1 * scale); x++) {
      const i = (y * image.width + x) * 3;
      if (alike((image.data[i]! << 16) | (image.data[i + 1]! << 8) | image.data[i + 2]!, paper)) own++;
      all++;
    }
  return all > 0 && own < 0.7 * all;
}

/** Textes clairs sans rien de foncé derrière eux : écrits dans une couleur qui se lit ; fond du paragraphe jamais répété. */
function readable(item: Item, shade: string | null, color: string): Item {
  if (item.kind === "table")
    return {
      ...item,
      rows: item.rows.map((r) => ({
        ...r,
        cells: r.cells.map((c) => ({ ...c, content: c.content.map((x) => readable(x, c.shade ?? shade, color)) })),
      })),
    };
  if (item.kind !== "para") return item;
  const behind = item.shade ?? shade;
  if (!item.runs.some((r) => r.back || (r.pale && !behind))) return item;
  const runs: Run[] = [];
  for (const { back, ...r } of item.runs) {
    const marked = back && back !== behind ? back : null;
    const next: Run = marked ? { ...r, back: marked } : r.pale && !behind ? { ...r, color } : r;
    const last = runs.at(-1);
    if (last && sameStyle(last, next)) last.text += next.text;
    else runs.push(next);
  }
  return { ...item, runs };
}

/** Word refuse d'ouvrir un tableau de plus de 63 colonnes : les dernières se partagent la même. */
function narrow(g: Grid): Grid {
  const last = 62;
  if (g.xs.length <= last + 2) return g;
  const rows = g.rows.map((r): GridRow => {
    const kept = r.cells.filter((c) => c.col < last).map((c) => ({ ...c, span: Math.min(c.span, last - c.col) }));
    const words = r.cells.filter((c) => c.col >= last).flatMap((c) => c.words);
    return { ...r, cells: [...kept, { col: last, span: 1, start: true, words }] };
  });
  return { ...g, xs: [...g.xs.slice(0, last + 1), g.xs.at(-1)!], rows };
}

/** Suites de lignes à plusieurs cases d'un groupe : une ligne de prose les sépare, un intitulé court non. */
function runs(group: Row[]): Row[][] {
  const out: Row[][] = [];
  const wide = Math.max(...group.map((r) => r.cells.at(-1)!.x1 - r.cells[0]!.x0));
  // Une puce et son texte, ou une ligne de prose.
  const prose = (r: Row) =>
    (r.cells.length === 2 && PICTOS.test(r.cells[0]!.text)) ||
    r.cells.some((c) => c.text.length > 60 || (r.cells.length === 1 && c.x1 - c.x0 > 0.55 * wide));
  let run: Row[] = [];
  const close = () => {
    const first = run.findIndex((r) => r.cells.length > 1);
    if (first >= 0) out.push(run.slice(first, run.findLastIndex((r) => r.cells.length > 1) + 1));
    run = [];
  };
  for (const r of group)
    if (prose(r)) close();
    else run.push(r);
  close();
  return out;
}

/** Cases d'un tableau sans trait au plus : au-delà, la page est fabriquée et reste du texte (C13-183). */
const MOST_CELLS = 100_000;

/** Tableaux sans trait : lignes dont les cases s'alignent, à textes courts. Deux colonnes de journal n'en sont pas un. */
export function looseTables(words: PlacedWord[], right: number): Grid[] {
  const out: Grid[] = [];
  const multi = (r: Row) => r.cells.length > 1;
  for (const g of rowGroups(words).flatMap(runs)) {
    const { cols, clash } = columnsOf(g);
    const cells = g.flatMap((r) => r.cells);
    if (cols.length < 2 || clash || cols.length * g.length > MOST_CELLS || g.filter(multi).length < 0.6 * g.length)
      continue;
    if (median(cells.map((c) => c.text.length)) > 28) continue;
    if (g.length === 1 && g[0]!.cells.some((c, i, all) => i && c.x0 - all[i - 1]!.x1 < 2 * (g[0]!.y1 - g[0]!.y0)))
      continue;
    const xs = cols.map(([a], i) => (i ? (cols[i - 1]![1] + a) / 2 : a - 2));
    xs.push(Math.max(right, cols.at(-1)![1] + 2));
    const rows = g.map((r, i): GridRow => {
      const row: GridRow = { y0: r.y0, y1: g[i + 1]?.y0 ?? r.y1, cells: [] };
      const start = r.cells.map((c) => columnOf(c, cols));
      for (let c = 0; c < cols.length;) {
        const at = start.indexOf(c);
        const cell = r.cells[at];
        // Un texte plus large que sa colonne prend les cases vides qui suivent.
        let span = 1;
        while (cell && c + span < cols.length && !start.includes(c + span) && cell.x1 > cols[c + span]![0]) span++;
        row.cells.push({
          col: c,
          span,
          start: true,
          words: r.cells.filter((_, k) => start[k] === c).flatMap((x) => x.words),
        });
        c += span;
      }
      return row;
    });
    out.push({ xs, y0: g[0]!.y0, y1: g.at(-1)!.y1, rows, words: new Set(cells.flatMap((c) => c.words)) });
  }
  return out;
}
