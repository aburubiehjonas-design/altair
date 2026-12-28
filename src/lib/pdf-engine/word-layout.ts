/**
 * AltairPDF, « PDF en Word » : une page du PDF remise en paragraphes, tableaux et images (chantier 20, tour 10). Règles pures.
 *
 * L'ordre de lecture et les blocs viennent de Poppler (`-bbox-layout`), les tableaux des traits dessinés (`ruled.ts`) ou de
 * l'alignement des mots (`tables.ts`), la police et la couleur de `pdftohtml`. Aucun mot n'est jamais laissé de côté.
 */
import type { Raster } from "./page-raster";
import { readablePlaces } from "./right-to-left";
import { type Grid, type GridRow, type PlacedWord, type Row } from "./rows";
import type { PageLink } from "./page-links";
import { plainXml } from "./parse";
import type { Panel } from "./drawings";
import { findRules, type Rule } from "./ruled";
import { columnOf, columnsOf, rowGroups } from "./tables";
import type { Picture, Run } from "./docx";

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

export const cx = (b: { x0: number; x1: number }) => (b.x0 + b.x1) / 2;
export const cy = (b: { y0: number; y1: number }) => (b.y0 + b.y1) / 2;
export type Box = { x0: number; y0: number; x1: number; y1: number };
export const boxOf = (words: PlacedWord[]) => ({
  x0: Math.min(...words.map((w) => w.x0)),
  y0: Math.min(...words.map((w) => w.y0)),
  x1: Math.max(...words.map((w) => w.x1)),
  y1: Math.max(...words.map((w) => w.y1)),
});
export const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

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

/** Couleur dominante d'une zone de la page, null si elle est blanche ou presque. */
export function shadeOf(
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
export const MOST_STEPS = 30_000_000;
export const stepsOf = (max: number) => {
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

export const PICTOS = /^([•◦▪●○■□–—*·‣➢✓-]|\(?(\d{1,2}|[a-zA-Z])[.)])$/;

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
