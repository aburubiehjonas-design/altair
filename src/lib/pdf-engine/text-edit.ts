/**
 * AltairPDF, « Modifier le texte » : corriger une ligne déjà écrite dans le PDF, dans sa propre police.
 *
 * - Les lignes et leurs polices sont lues par Poppler (`pdftohtml -xml`), leurs cadres affinés au centième de point par
 *   `pdftotext -bbox` (mots). Le texte du document est une donnée, jamais une instruction.
 * - La nouvelle ligne est écrite avec la police embarquée du PDF elle-même (même objet police, même encodage) quand
 *   toutes ses lettres y sont ; sinon avec la police complète du même nom installée sur le serveur ; sinon avec la plus
 *   proche (empattements, graisse, italique). Le cas est connu et montré AVANT l'enregistrement (`checkReplacement`).
 * - L'ancienne ligne est recouverte par le fond exact de la page, sans son texte : Ghostscript produit une copie de la
 *   page sans aucun texte (`-dFILTERTEXT`), posée en vectoriel et découpée au cadre de la ligne. Aucun rectangle blanc,
 *   le fond coloré, les images et les ornements restent tels quels. L'ancien texte reste dans le fichier sous ce fond
 *   (comme un masque) : la note du résultat le dit ; « Caviarder » le supprime vraiment.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFObject,
} from "pdf-lib";
import { Encodings, Font, FontNames } from "@pdf-lib/standard-fonts";
import { openPdf } from "./open-pdf";
import { PdfEngineError, oneJobAtATime, runEngine, withWorkDir } from "./exec";
import { joinedDrawnFonts } from "./drawn-font";
import { fontOf } from "./font-names";
import { plainXml } from "./parse";
import { preparePdf, type InputFile } from "./prepare";
import { headOf, streamBytes } from "./stream-bytes";

// ————————————————————————————————————————— lignes de la page —————————————————————————————————————————

/** Une ligne de texte de la page affichée. Positions en fractions de la page (0 à 1, origine en haut à gauche). */
export interface TextLine {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Texte tel que Poppler le lit. */
  text: string;
  /** Nom complet de la police dans le PDF (BaseFont, préfixe de sous-ensemble compris). */
  font: string;
  /** Taille en points. */
  size: number;
  /** Couleur « #rrggbb ». */
  color: string;
  /** Alignement déduit des lignes voisines : gauche, centré ou droite (une ligne plus longue garde son axe). */
  align?: Align;
  /** Police de chaque mot de `text`, quand la ligne en mêle plusieurs (« Total : **12,50 €** net »). */
  wordFonts?: string[];
}

export type Align = "g" | "c" | "d";

/** Poppler plafonne le zoom XML à 3 : positions à 1/3 de point, affinées ensuite par `pdftotext -bbox`. */
const ZOOM = 3;
const LINES_MAX = 2000;

type Spec = { size: number; family: string; color: string };
const plainFamily = (name: string) =>
  name.replace(/^[A-Z]{6}\+/, "").replace(/[^a-z]|bold|italic|oblique|regular|roman|mt/gi, "");

/**
 * Poppler réunit en une ligne des morceaux gras, maigres ou penchés d'une même famille, sous la police du premier. Police de
 * chaque mot, d'après les balises et les polices de la page ; undefined pour une ligne d'une seule police. Règle pure.
 */
export function wordFontsOf(inner: string, spec: Spec, specs: Iterable<Spec>): string[] | undefined {
  const all = [...specs].filter((s) => s.size === spec.size && s.color === spec.color);
  let [bold, italic] = [false, false];
  const letters: string[] = [];
  let text = "";
  for (const bit of inner.split(/(<\/?[a-z][^>]{0,200}>)/i)) {
    if (/^<\/?b>$/i.test(bit)) bold = bit[1] !== "/";
    else if (/^<\/?i>$/i.test(bit)) italic = bit[1] !== "/";
    if (bit.startsWith("<")) continue;
    const looks = (f: string) => /bold/i.test(f) === bold && /ital|obliq/i.test(f) === italic;
    const font = looks(spec.family)
      ? spec
      : all.find((s) => looks(s.family) && plainFamily(s.family) === plainFamily(spec.family));
    for (const c of plainXml(bit)) {
      text += c;
      for (let i = 0; i < c.length; i++) letters.push((font ?? spec).family);
    }
  }
  if (letters.every((f) => f === letters[0])) return undefined;
  return [...text.matchAll(/\S+/g)].map((m) => {
    // Une virgule maigre collée à un mot gras : le mot garde la police de la plupart de ses lettres.
    const own = letters.slice(m.index, m.index + m[0].length);
    return own.toSorted((a, b) => own.filter((f) => f === b).length - own.filter((f) => f === a).length)[0]!;
  });
}

/** Lit la sortie `pdftohtml -xml -zoom 3` d'une page. Règle pure. */
export function parsePdftohtmlXml(xml: string): { width: number; height: number; lines: TextLine[] } {
  const page = /<page\b[^>]*\bheight="([\d.]+)"[^>]*\bwidth="([\d.]+)"/.exec(xml);
  if (!page) return { width: 0, height: 0, lines: [] };
  const height = Number(page[1]),
    width = Number(page[2]);
  const specs = new Map<string, Spec>();
  for (const m of xml.matchAll(/<fontspec\b([^>]*)\/>/g)) {
    const a = attrs(m[1]!);
    if (a.id) specs.set(a.id, { size: Number(a.size), family: plainXml(a.family ?? ""), color: a.color ?? "#000000" });
  }
  const lines: TextLine[] = [];
  for (const m of xml.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const a = attrs(m[1]!);
    const spec = specs.get(a.font ?? "");
    const text = plainXml(m[2]!).replace(/\s+/g, " ").trim();
    const fonts = spec && /<[bi]>/i.test(m[2]!) ? wordFontsOf(m[2]!, spec, specs.values()) : undefined;
    const [top, left, w, h] = [a.top, a.left, a.width, a.height].map(Number) as [number, number, number, number];
    if (!spec || !text || !(w > 0) || !(h > 0) || !width || !height) continue;
    lines.push({
      x: left / width,
      y: top / height,
      w: w / width,
      h: h / height,
      text,
      font: spec.family,
      size: Math.round((spec.size / ZOOM) * 10) / 10,
      color: /^#[0-9a-f]{6}$/i.test(spec.color) ? spec.color.toLowerCase() : "#000000",
      ...(fonts ? { wordFonts: fonts } : {}),
    });
    if (lines.length >= LINES_MAX) break;
  }
  return { width: width / ZOOM, height: height / ZOOM, lines };
}

function attrs(s: string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const m of s.matchAll(/(\w+)="([^"]*)"/g)) o[m[1]!] = m[2]!;
  return o;
}

export type Word = { x0: number; y0: number; x1: number; y1: number; t: string; f?: string };

/** Mots de `pdftotext -bbox` (points, flottants) en fractions de la page. Règle pure. */
export function parseBboxWords(html: string, landscape: boolean): Word[] {
  const page = /<page\b[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(html);
  if (!page) return [];
  let [W, H] = [Number(page[1]), Number(page[2])];
  if (!W || !H) return [];
  // Page tournée (/Rotate 90 ou 270) : pdftotext donne la taille non tournée mais les mots dans la page affichée.
  if (W > H !== landscape) [W, H] = [H, W];
  const out: Word[] = [];
  for (const m of html.matchAll(/<word\b([^>]*)>([\s\S]*?)<\/word>/g)) {
    const a = attrs(m[1]!);
    out.push({
      x0: Number(a.xMin) / W,
      y0: Number(a.yMin) / H,
      x1: Number(a.xMax) / W,
      y1: Number(a.yMax) / H,
      t: plainXml(m[2]!),
    });
  }
  return out;
}

/** Ligne de base d'un mot : Poppler place le haut du cadre à 0,95 fois la taille au-dessus, le bas à 0,35 en dessous. */
export const baseOf = (w: { y0: number; y1: number }) => w.y0 + ((w.y1 - w.y0) * 0.95) / 1.3;

/** Mots rangés par hauteur, rendus dans leur ordre de lecture : chaque ligne ne regarde que ses voisins, pas toute la page. */
function heightIndex(words: readonly Word[], at: (w: Word) => number) {
  const list = words.map((w, i) => ({ w, i, y: at(w) })).sort((a, b) => a.y - b.y);
  const first = (y: number) => {
    let [low, high] = [0, list.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid]!.y < y) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return (from: number, to: number, spend: (n: number) => boolean): Word[] | null => {
    const start = first(from);
    let end = start;
    while (end < list.length && list[end]!.y <= to)
      if (!spend(1)) return null;
      else end++;
    return list
      .slice(start, end)
      .sort((a, b) => a.i - b.i)
      .map((x) => x.w);
  };
}

/** Comparaisons permises pour toute une page : une page ordinaire en demande moins de 100 000. */
const MOST_REFINED = 1_500_000;

/**
 * Affine le cadre de chaque ligne avec les mots qu'il contient (même ligne de base, même étendue), et la coupe là où
 * les mots sont très espacés (un prix, puis une icône, puis un autre prix) : chaque morceau se corrige à sa place.
 * `pageW`/`pageH` = taille affichée en points. Règle pure.
 */
export function refineLines(lines: TextLine[], words: Word[], pageW: number, pageH: number): TextLine[] {
  // Des milliers de morceaux écrits à la même hauteur se comparent tous entre eux : un seul budget pour la page, puis les
  // lignes restantes gardent leur cadre d'origine (audit 360°, C13-234 : 7 s d'arrêt du site avec un PDF de 700 Ko).
  let left = MOST_REFINED;
  const spend = (n: number) => (left -= n) >= 0;
  // Un même morceau lu deux fois (texte doublé par le logiciel d'origine) n'est proposé qu'une fois.
  const seen = new Set<string>();
  const byTop = heightIndex(words, (w) => w.y0);
  const byBase = heightIndex(
    words.filter((w) => w.f),
    baseOf,
  );
  return lines.flatMap(split).filter((l) => {
    const k = `${l.x.toFixed(4)}:${l.y.toFixed(4)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  /** Mots d'une ligne dont les deux lectures n'ont pas la même hauteur (lettres dessinées) : la rangée qui dit le même texte. */
  function rowOf(l: Omit<TextLine, "wordFonts">): Word[] {
    const near = (byBase(l.y, l.y + l.h, spend) ?? [])
      .filter((w) => {
        const x = (w.x0 + w.x1) / 2;
        return x > l.x && x < l.x + l.w && baseOf(w) > l.y && baseOf(w) < l.y + l.h;
      })
      .sort((a, b) => a.x0 - b.x0);
    const letters = (t: string) => t.normalize("NFKC").replace(/\s/g, "");
    for (const first of near.slice(0, 20)) {
      const row = near.filter((w) => Math.abs(baseOf(w) - baseOf(first)) < 0.1 * (first.y1 - first.y0));
      if (row[0] === first && letters(row.map((w) => w.t).join("")) === letters(l.text)) return row;
    }
    return [];
  }
  function split({ wordFonts, ...l }: TextLine): TextLine[] {
    const tol = l.h * 0.35;
    // Un mot à cheval sur deux styles (« **Modèle**, ») est lu d'un bloc : chaque ligne n'en prend que ce qui lui revient.
    const edge = 1 / Math.max(1, pageW);
    // Un autre morceau de la page porte-t-il le reste de ce mot ? Deux polices n'ont pas la même hauteur : un tiers suffit.
    let level: TextLine[] | undefined;
    const shared = (w: Word) =>
      !spend(level?.length ?? lines.length) ||
      (level ??= lines.filter((o) => o.y < l.y + l.h + tol && o.y + o.h > l.y - tol)).some(
        (o) =>
          (o.x !== l.x || o.y !== l.y || o.text !== l.text) &&
          Math.min(o.y + o.h, w.y1) - Math.max(o.y, w.y0) > 0.3 * Math.min(o.h, w.y1 - w.y0) &&
          Math.min(w.x1, o.x + o.w) - Math.max(w.x0, o.x) > edge / 2,
      );
    const tokens = l.text.split(" ");
    const sameHeight = byTop(l.y - tol, l.y + tol, spend);
    if (!sameHeight) return [l];
    const inside = sameHeight
      .filter(
        (w) =>
          Math.abs(w.y0 - l.y) < tol &&
          Math.abs(w.y1 - (l.y + l.h)) < tol &&
          Math.min(w.x1, l.x + l.w) - Math.max(w.x0, l.x) > Math.min(edge, (w.x1 - w.x0) / 2),
      )
      .map((w) => ({
        ...w,
        x0: w.x0 < l.x - edge ? l.x : w.x0,
        x1: w.x1 > l.x + l.w + edge ? l.x + l.w : w.x1,
        from: w,
      }))
      .sort((a, b) => a.x0 - b.x0)
      .map(({ from, ...w }, i, all) => {
        if (all.length !== tokens.length) return w;
        // Une parenthèse rangée dans une autre police échappe à la lecture par ligne, pas à la lecture par mot.
        const seen = w.t.replace(/\s+/g, " ").trim();
        const [before, after] = seen.split(tokens[i]!, 2);
        const signs = /^[\p{P}\p{S}]+$/u.test(`${before}${after ?? "x"}`);
        const more = signs && !shared(from);
        const t = more ? seen : tokens[i]!;
        if (more) [w.x0, w.x1] = [from.x0, from.x1];
        return { ...w, t, f: w.f ?? wordFonts?.[i] };
      });
    const row = rowOf(l);
    if (row.length > inside.length) inside.splice(0, inside.length, ...row);
    if (!inside.length) return [l];
    const groups: Word[][] = [[inside[0]!]];
    for (const w of inside.slice(1)) {
      const prev = groups.at(-1)!.at(-1)!;
      const gap = (w.x0 - prev.x1) * pageW;
      if (gap > 0.6 * (w.y1 - w.y0) * pageH || w.f !== prev.f) groups.push([w]);
      else groups.at(-1)!.push(w);
    }
    const box = (g: Word[]) => {
      const x = Math.min(...g.map((w) => w.x0)),
        y = Math.min(...g.map((w) => w.y0));
      return { x, y, w: Math.max(...g.map((w) => w.x1)) - x, h: Math.max(...g.map((w) => w.y1)) - y };
    };
    if (groups.length === 1) {
      const text = inside.length === tokens.length ? inside.map((w) => w.t).join(" ") : l.text;
      return [{ ...l, ...box(inside), text, font: inside[0]!.f ?? l.font }];
    }
    return groups.map((g) => ({ ...l, ...box(g), text: g.map((w) => w.t).join(" "), font: g[0]!.f ?? l.font }));
  }
}

/** Lignes de texte d'une page (Poppler). `path` = PDF déjà déchiffré par `preparePdf`. */
export async function readTextLines(
  dir: string,
  path: string,
  page: number,
  /** Complète les mots lus par Poppler (police des lettres dessinées). */
  named: (words: Word[]) => Word[] = (words) => words,
): Promise<TextLine[]> {
  const pg = ["-f", String(page), "-l", String(page)];
  const r = await runEngine(
    "pdftohtml",
    ["-xml", "-i", "-stdout", "-q", "-fontfullname", "-zoom", String(ZOOM), ...pg, path],
    { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 },
  );
  if (r.code !== 0) return [];
  const shown = parsePdftohtmlXml(r.stdout.toString("utf8"));
  const lines = shown.lines;
  const b = await runEngine("pdftotext", ["-q", "-bbox", ...pg, path, "-"], {
    cwd: dir,
    maxOutputBytes: 32 * 1024 * 1024,
  });
  return alignLines(
    b.code === 0
      ? refineLines(
          lines,
          named(parseBboxWords(b.stdout.toString("utf8"), shown.width > shown.height)),
          shown.width,
          shown.height,
        )
      : lines,
  );
}

/**
 * Alignement de chaque ligne, lu sur ses voisines du même bloc (au-dessus ou en dessous, qui la chevauchent) : bords
 * gauches communs, centres communs ou bords droits communs (colonne de prix). Sans voisine, la ligne reste à gauche.
 * Règle pure.
 */
export function alignLines(lines: TextLine[]): TextLine[] {
  const TOL = 0.004;
  return lines.map((l) => {
    const n = { g: 0, c: 0, d: 0 };
    for (const o of lines) {
      if (o === l || Math.abs(o.y - l.y) > 4 * Math.max(l.h, o.h) || o.x >= l.x + l.w || o.x + o.w <= l.x) continue;
      if (Math.abs(o.x - l.x) < TOL) n.g++;
      if (Math.abs(o.x + o.w / 2 - (l.x + l.w / 2)) < TOL) n.c++;
      if (Math.abs(o.x + o.w - (l.x + l.w)) < TOL) n.d++;
    }
    const align: Align = n.c > n.g && n.c >= n.d ? "c" : n.d > n.g ? "d" : "g";
    return { ...l, align };
  });
}

/** Décalage (en points) de la nouvelle ligne pour garder l'axe de l'ancienne : rien à gauche, moitié au centre. */
export function alignShift(align: Align, oldWidth: number, newWidth: number): number {
  return align === "c" ? (oldWidth - newWidth) / 2 : align === "d" ? oldWidth - newWidth : 0;
}

/**
 * Espacement de la ligne d'origine, à garder : `word` après chaque espace (ligne justifiée, qui se recale sur l'ancienne
 * largeur), `letter` après chaque lettre (titre espacé). Largeurs en points, `natural` = sans espacement. Règle pure.
 */
export function keptSpacing(
  before: { text: string; width: number; natural: number },
  after: { text: string; natural: number },
  size: number,
  /** Ligne centrée ou à droite : elle garde son axe, pas sa largeur. */
  free = false,
): { word: number; letter: number } {
  const none = { word: 0, letter: 0 };
  const extra = before.width - before.natural;
  const spaces = (t: string) => t.split(" ").length - 1;
  const [n, m] = [spaces(before.text), spaces(after.text)];
  const each = extra / Math.max(1, n) / size;
  if (n && Math.abs(each) < 0.45) {
    // Presque rien (approche des lettres, justification légère) : le même écart suffit, sans se recaler.
    if (Math.abs(each) < 0.03) return { word: each * size, letter: 0 };
    if (each > 0 && !m) return none;
    // Trop peu pour une ligne justifiée (« San Bernardino » d'un tableau) : étirée, la ligne raccourcie aurait des trous.
    if (each > 0 && (free || each < 0.08)) return { word: each * size, letter: 0 };
    if (each > 0)
      return { word: Math.min(0.45, Math.max(-0.06, (before.width - after.natural) / m / size)) * size, letter: 0 };
  }
  const letter = extra / Math.max(1, before.text.length - 1);
  // Texte serré (titre resserré, ponctuation chinoise rapprochée) : la nouvelle ligne l'est autant, sinon elle déborderait.
  const tight = letter < 0 && letter > -0.25 * size;
  return tight || (letter > 0.03 * size && letter < 1.5 * size) ? { word: 0, letter } : none;
}

// ————————————————————————————————————————— encodage des polices —————————————————————————————————————————

/** Codes d'une police : caractère Unicode → code (octets en hexadécimal) ; `bytes` = longueur d'un code. */
export interface FontCodes {
  bytes: number;
  map: Map<string, string>;
  /** Autres signes de la même lettre (petites capitales, chiffres anciens) : code → lettre. */
  twins?: Map<string, string>;
}

const hexToStr = (h: string) => {
  let s = "";
  for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  if (h.length % 4 === 2) s += String.fromCharCode(parseInt(h.slice(-2), 16));
  return s;
};
const pad = (n: number, bytes: number) =>
  n
    .toString(16)
    .padStart(bytes * 2, "0")
    .toUpperCase();

/** Textes entre deux mots d'une table de police, en une seule lecture (C13-031) ; un bloc jamais fermé est ignoré. */
const blocs = (texte: string, debut: string, fin: string): string[] =>
  texte
    .split(debut)
    .slice(1)
    .flatMap((p) => (p.includes(fin) ? [p.slice(0, p.indexOf(fin))] : []));

/**
 * Lectures permises (lettres, chasses, texte des tables) pour toutes les polices d'un document. Une police normale en demande
 * quelques centaines, une police chinoise 60 000 ; au-delà, elles se lisent sans leurs tables (C13-115).
 */
export type Reads = { left: number };
export const fontReads = (): Reads => ({ left: 1_500_000 });

/** Lit une table ToUnicode (bfchar, bfrange, codespacerange) à l'envers : lettre → code. Règle pure. */
export function parseToUnicode(cmap: string, reads = fontReads()): FontCodes {
  reads.left -= cmap.length >> 5;
  const map = new Map<string, string>();
  const twins = new Map<string, string>();
  let bytes = 0;
  const cs = blocs(cmap, "begincodespacerange", "endcodespacerange")[0];
  if (cs !== undefined) {
    const m = /<([0-9a-f]+)>/i.exec(cs);
    if (m) bytes = m[1]!.length / 2;
  }
  const put = (code: string, uni: string) => {
    reads.left--;
    if (uni.length > 2 || [...uni].length !== 1) return; // ligatures : jamais réutilisées pour une seule lettre
    if (!bytes) bytes = code.length / 2;
    if (!map.has(uni)) map.set(uni, code.toUpperCase());
    else if (map.get(uni) !== code.toUpperCase()) twins.set(code.toUpperCase(), uni);
  };
  for (const block of blocs(cmap, "beginbfchar", "endbfchar"))
    for (const m of block.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi))
      if (reads.left > 0 && m[2]!.length <= 8) put(m[1]!, hexToStr(m[2]!));
  for (const block of blocs(cmap, "beginbfrange", "endbfrange")) {
    for (const m of block.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(<[0-9a-f]*>|\[[^\][]*\])/gi)) {
      const lo = parseInt(m[1]!, 16),
        hi = parseInt(m[2]!, 16),
        n = m[1]!.length / 2;
      if (reads.left <= 0) break;
      if (hi < lo || hi - lo > 0xffff) continue;
      if (m[3]!.startsWith("[")) {
        const dst = [...m[3]!.matchAll(/<([0-9a-f]*)>/gi)].map((d) => d[1]!);
        dst.forEach((d, i) => reads.left > 0 && d.length <= 8 && lo + i <= hi && put(pad(lo + i, n), hexToStr(d)));
      } else if (m[3]!.length <= 10) {
        const start = hexToStr(m[3]!.slice(1, -1));
        const base = start.charCodeAt(start.length - 1);
        for (let c = lo; c <= hi && reads.left > 0; c++)
          put(pad(c, n), start.slice(0, -1) + String.fromCharCode(base + c - lo));
      }
    }
  }
  return { bytes: bytes || 1, map, ...(twins.size ? { twins } : {}) };
}

/**
 * Codes à employer quand plusieurs signes d'une police donnent la même lettre : celui de la ligne d'origine, sinon le plus
 * fréquent de la page. Le premier venu était parfois une petite capitale. `line`, `page` : nombre d'emplois de chaque code. Règle pure.
 */
export function usualCodes(codes: FontCodes, line: Map<string, number>, page: Map<string, number>): FontCodes {
  if (!codes.twins) return codes;
  const map = new Map(codes.map);
  const weight = (code: string) => (line.get(code) ?? 0) * 1e6 + (page.get(code) ?? 0);
  for (const [code, ch] of codes.twins) if (weight(code) > weight(map.get(ch)!)) map.set(ch, code);
  return { ...codes, map };
}

/** Windows-1252 (WinAnsiEncoding) pour 0x80-0x9F ; le reste = Latin-1. */
const CP1252_HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
export const winAnsi = (c: number) => (c >= 0x80 && c <= 0x9f ? CP1252_HIGH[c - 0x80]! : String.fromCharCode(c));

/** MacRomanEncoding pour 0x80-0xFF : PDF enregistrés depuis un Mac. */
const MAC_HIGH =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄¤‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";
export const macRoman = (c: number) => (c >= 0x80 ? MAC_HIGH[c - 0x80]! : String.fromCharCode(c));

const GLYPHS: Record<string, string> = {
  space: " ",
  exclam: "!",
  quotedbl: '"',
  numbersign: "#",
  dollar: "$",
  percent: "%",
  ampersand: "&",
  quotesingle: "'",
  quoteright: "’",
  quoteleft: "‘",
  parenleft: "(",
  parenright: ")",
  asterisk: "*",
  plus: "+",
  comma: ",",
  hyphen: "-",
  period: ".",
  slash: "/",
  colon: ":",
  semicolon: ";",
  less: "<",
  equal: "=",
  greater: ">",
  question: "?",
  at: "@",
  bracketleft: "[",
  backslash: "\\",
  bracketright: "]",
  underscore: "_",
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  Euro: "€",
  euro: "€",
  endash: "–",
  emdash: "—",
  bullet: "•",
  ellipsis: "…",
  quotedblleft: "“",
  quotedblright: "”",
  guillemotleft: "«",
  guillemotright: "»",
  degree: "°",
  periodcentered: "·",
  oe: "œ",
  OE: "Œ",
  ae: "æ",
  AE: "Æ",
  germandbls: "ß",
  trademark: "™",
  copyright: "©",
  registered: "®",
  section: "§",
  ff: "ﬀ",
  fi: "ﬁ",
  fl: "ﬂ",
  ffi: "ﬃ",
  ffl: "ﬄ",
};
/** Lettres d'un signe double (« ﬀ » → « ff »). Règle pure. */
export const plainLigatures = (t: string) => t.replace(/[\ufb00-\ufb06]/g, (c) => c.normalize("NFKC"));
const ACCENTS: Record<string, string> = {
  acute: "\u0301",
  grave: "\u0300",
  circumflex: "\u0302",
  dieresis: "\u0308",
  cedilla: "\u0327",
  tilde: "\u0303",
  ring: "\u030a",
};

/** Nom de glyphe PostScript → lettre (« eacute » → « é », « uni00E9 » → « é »). Règle pure. */
export function glyphChar(name: string): string | null {
  if (GLYPHS[name]) return GLYPHS[name]!;
  if (/^[A-Za-z]$/.test(name)) return name;
  const uni = /^uni([0-9A-F]{4})$/.exec(name) ?? /^u([0-9A-F]{4,6})$/.exec(name);
  if (uni) return String.fromCodePoint(parseInt(uni[1]!, 16));
  const acc = /^([A-Za-z])(acute|grave|circumflex|dieresis|cedilla|tilde|ring)$/.exec(name);
  if (acc) return (acc[1]! + ACCENTS[acc[2]!]!).normalize("NFC");
  return null;
}

/** Codage qu'une police Type 1 porte dans son propre fichier (« dup 27 /ff put »), comme LaTeX les écrit. Règle pure. */
export function ownCodes(head: string): Map<number, string> {
  const out = new Map<number, string>();
  const from = head.indexOf("/Encoding");
  const to = head.indexOf("eexec");
  if (from < 0) return out;
  for (const m of head.slice(from, to < from ? undefined : to).matchAll(/\bdup (\d{1,3}) ?\/([\w.]{1,40}) put\b/g)) {
    const ch = glyphChar(m[2]!);
    if (ch && Number(m[1]) < 256) out.set(Number(m[1]), ch);
  }
  return out;
}

/** Lettres et chiffres que la police embarquée annonce posséder (/CharSet) ; null si elle n'en dit rien. */
function lettersInside(font: PDFDict, reads: Reads): Set<string> | null {
  const about = font.lookup(PDFName.of("FontDescriptor"));
  const set = about instanceof PDFDict ? about.lookup(PDFName.of("CharSet")) : undefined;
  if (!(set instanceof PDFString || set instanceof PDFHexString)) return null;
  const names = set.decodeText().slice(0, 20_000).split("/");
  reads.left -= names.length;
  const letters = new Set(names.flatMap((n) => glyphChar(n.trim()) ?? []));
  return letters.size ? letters : null;
}

/**
 * Codes d'une police simple sans ToUnicode : WinAnsi ou MacRoman + /Differences, seulement les codes ayant une largeur.
 * `sure` : seulement ce que le PDF déclare lui-même, pour compléter une table ToUnicode qui ne dit pas tout (LaTeX).
 */
function simpleCodes(font: PDFDict, reads: Reads, sure = false): FontCodes {
  const map = new Map<string, string>();
  const first = numOf(font.lookup(PDFName.of("FirstChar"))) ?? 0;
  const widths = font.lookup(PDFName.of("Widths"));
  const has = (c: number) => {
    if (!(widths instanceof PDFArray)) return true;
    const w = numOf(widths.lookup(c - first));
    return w !== null && w > 0;
  };
  const byCode = new Map<number, string>();
  const enc = font.lookup(PDFName.of("Encoding"));
  const base = enc instanceof PDFDict ? enc.lookup(PDFName.of("BaseEncoding")) : enc;
  const encName = base instanceof PDFName ? base.asString() : null;
  const letter = encName === "/MacRomanEncoding" ? macRoman : winAnsi;
  if (!sure || encName === "/MacRomanEncoding" || encName === "/WinAnsiEncoding")
    for (let c = 32; c < 256; c++) byCode.set(c, letter(c));
  const about = font.lookup(PDFName.of("FontDescriptor"));
  const file = encName || !(about instanceof PDFDict) ? undefined : about.lookup(PDFName.of("FontFile"));
  if (file instanceof PDFRawStream && (reads.left -= 4000) > 0) {
    const own = ownCodes(Buffer.from(headOf(file)).toString("latin1"));
    if (own.size) byCode.clear();
    for (const [code, ch] of own) byCode.set(code, ch);
  }
  if (enc instanceof PDFDict) {
    const diff = enc.lookup(PDFName.of("Differences"));
    if (diff instanceof PDFArray && (reads.left -= diff.size()) > 0) {
      let code = 0;
      for (let i = 0; i < diff.size(); i++) {
        const v = diff.lookup(i);
        if (v instanceof PDFNumber) code = v.asNumber();
        else if (v instanceof PDFName) {
          const ch = glyphChar(v.asString().slice(1));
          if (ch) byCode.set(code, ch);
          code++;
        }
      }
    }
  }
  const inside = lettersInside(font, reads);
  const known = (ch: string) => !inside || inside.has(ch) || !/[\p{L}\d]/u.test(ch);
  for (const [code, ch] of byCode) if (has(code) && known(ch) && !map.has(ch)) map.set(ch, pad(code, 1));
  return { bytes: 1, map };
}

const numOf = (v: PDFObject | undefined): number | null => (v instanceof PDFNumber ? v.asNumber() : null);

/** Largeur d'une espace dans une police qui n'en a pas, en fraction de la taille. */
const BLANK = 0.28;
/** Beaucoup de PDF (articles et livres faits avec LaTeX) n'ont pas d'espace dans leur police : ils avancent sans rien écrire. */
const noBlank = (codes: FontCodes) => !codes.map.has(" ");

/**
 * Code un texte avec une police ; renvoie les lettres absentes (rien n'est jamais remplacé en silence). `blanks` : espaces à
 * rendre par une avance, faute de signe dans la police.
 */
export function encodeWith(codes: FontCodes, text: string): { hex: string; missing: string[]; blanks: number } {
  let hex = "";
  let blanks = 0;
  const missing: string[] = [];
  const letters = [...text.normalize("NFC")].flatMap((ch) => (codes.map.has(ch) ? [ch] : [...plainLigatures(ch)]));
  for (const ch of letters) {
    const c = codes.map.get(ch) ?? (ch === "\u00a0" ? codes.map.get(" ") : undefined);
    if (c !== undefined) hex += c;
    else if (ch === " " || ch === "\u00a0") blanks++;
    else if (!missing.includes(ch)) missing.push(ch);
  }
  return { hex, missing, blanks };
}

/** Texte codé pour l'instruction TJ, avec `word` (en fraction de la taille) ajouté après chaque espace. Règle pure. */
export function spacedText(codes: FontCodes, text: string, word: number): string {
  const [after, cut] = noBlank(codes) ? [word + BLANK, /(?<=[ \u00a0])/] : [word, /(?<= )/];
  const kern = after ? ` ${Math.round(-after * 1000)} ` : "";
  const parts = text.split(cut).map((t) => `<${encodeWith(codes, t).hex}>`);
  return `[${parts.join(kern)}]`;
}

// ————————————————————————————————————————— polices du document —————————————————————————————————————————

export interface DocFont {
  /** BaseFont complet (« ABCDEF+PlayfairDisplay-Bold »). */
  name: string;
  ref: PDFRef;
  codes: FontCodes;
  /** Hauteur au-dessus de la ligne de base, en fraction de la taille (FontDescriptor /Ascent). */
  ascent: number;
  /** Profondeur sous la ligne de base (positive), en fraction de la taille (FontDescriptor /Descent). */
  descent: number;
  serif: boolean;
  bold: boolean;
  italic: boolean;
  /** Lettres dessinées (Type 3) : Poppler devine leur taille, elle se déduit de la largeur de la ligne. */
  drawn: boolean;
  /** Chasse de chaque code (millièmes de la taille), lue dans /W ou /Widths ; null si la police n'en donne pas. */
  widths: { map: Map<number, number>; dflt: number } | null;
}

/** Largeur d'un texte déjà codé (hexadécimal), en fraction de la taille ; null si la police ne donne pas ses chasses. */
export function textWidth(f: DocFont, hex: string, blanks = 0): number | null {
  if (!f.widths) return null;
  const step = f.codes.bytes * 2;
  let w = blanks * BLANK * 1000;
  for (let i = 0; i + step <= hex.length; i += step)
    w += f.widths.map.get(parseInt(hex.slice(i, i + step), 16)) ?? f.widths.dflt;
  return w / 1000;
}

/** Chasses d'une police CID (/W : « c [w1 w2 …] » ou « c1 c2 w »), /DW par défaut ; null au-delà des lectures permises. */
function cidWidths(kid: PDFDict, reads: Reads): { map: Map<number, number>; dflt: number } | null {
  const map = new Map<number, number>();
  const W = kid.lookup(PDFName.of("W"));
  if (W instanceof PDFArray) {
    let i = 0;
    while (i < W.size() && map.size < 70000) {
      if (--reads.left < 0) return null;
      const c1 = numOf(W.lookup(i));
      const next = W.lookup(i + 1);
      if (c1 === null) break;
      if (next instanceof PDFArray) {
        if ((reads.left -= next.size()) < 0) return null;
        for (let j = 0; j < next.size(); j++) {
          const v = numOf(next.lookup(j));
          if (v !== null) map.set(c1 + j, v);
        }
        i += 2;
      } else {
        const c2 = numOf(next);
        const v = numOf(W.lookup(i + 2));
        if (c2 === null || v === null) break;
        if ((reads.left -= Math.min(70000, Math.max(0, c2 - c1))) < 0) return null;
        for (let c = c1; c <= c2 && c - c1 < 70000; c++) map.set(c, v);
        i += 3;
      }
    }
  }
  return { map, dflt: numOf(kid.lookup(PDFName.of("DW"))) ?? 1000 };
}

/** Les polices que tout lecteur de PDF possède : un document les nomme sans donner leurs chasses. */
const STANDARD: [RegExp, FontNames[]][] = [
  [
    /^(Helvetica|Arial)/,
    [FontNames.Helvetica, FontNames.HelveticaBold, FontNames.HelveticaOblique, FontNames.HelveticaBoldOblique],
  ],
  [
    /^Times/,
    [FontNames.TimesRoman, FontNames.TimesRomanBold, FontNames.TimesRomanItalic, FontNames.TimesRomanBoldItalic],
  ],
  [/^Courier/, [FontNames.Courier, FontNames.CourierBold, FontNames.CourierOblique, FontNames.CourierBoldOblique]],
];
function standardWidths(f: PDFDict, reads: Reads): { map: Map<number, number>; dflt: number } | null {
  const base = f.lookup(PDFName.of("BaseFont"));
  const name = base instanceof PDFName ? base.decodeText() : "";
  const looks = STANDARD.find(([is]) => is.test(name))?.[1];
  // Ses 224 signes comptent comme ceux d'un tableau : 40 000 polices sur une page arrêtaient le site 4,5 s (C13-238).
  if (!looks || (reads.left -= 224) < 0) return null;
  const font = Font.load(looks[(/bold/i.test(name) ? 1 : 0) + (/ital|obliq/i.test(name) ? 2 : 0)]!);
  const map = new Map<number, number>();
  for (const [ch, code] of simpleCodes(f, reads).map) {
    const point = ch.codePointAt(0)!;
    if (!Encodings.WinAnsi.canEncodeUnicodeCodePoint(point)) continue;
    const w = font.getWidthOfGlyph(Encodings.WinAnsi.encodeUnicodeCodePoint(point).name);
    if (w !== undefined) map.set(parseInt(code, 16), w);
  }
  return map.size ? { map, dflt: 0 } : null;
}

/** Chasses d'une police simple (/FirstChar + /Widths) ; null pour une police inconnue sans tableau. */
function simpleWidths(
  f: PDFDict,
  desc: PDFDict | null,
  reads: Reads,
): { map: Map<number, number>; dflt: number } | null {
  const arr = f.lookup(PDFName.of("Widths"));
  if (!(arr instanceof PDFArray)) return standardWidths(f, reads);
  if ((reads.left -= arr.size()) < 0) return null;
  const first = numOf(f.lookup(PDFName.of("FirstChar"))) ?? 0;
  const map = new Map<number, number>();
  for (let i = 0; i < arr.size(); i++) {
    const v = numOf(arr.lookup(i));
    if (v !== null) map.set(first + i, v);
  }
  return { map, dflt: numOf(desc?.lookup(PDFName.of("MissingWidth"))) ?? 0 };
}

/** Lettres dessinées (Type 3) : leurs chasses, données dans le repère de la police, ramenées en millièmes ; null si on ne sait pas. */
function drawnWidths(f: PDFDict, reads: Reads): { map: Map<number, number>; dflt: number } | null {
  const m = f.lookup(PDFName.of("FontMatrix"));
  if (!(m instanceof PDFArray) || !(f.lookup(PDFName.of("Widths")) instanceof PDFArray)) return null;
  const [across, up] = [numOf(m.lookup(0)) ?? 0, numOf(m.lookup(1)) ?? 0];
  const w = across > 0 && !up ? simpleWidths(f, null, reads) : null;
  return w && { map: new Map([...w.map].map(([code, v]) => [code, v * across * 1000])), dflt: 0 };
}

/** Chasses d'une police de la page, pour suivre le texte lettre à lettre ; null si on ne sait pas les lire. */
export function glyphWidths(f: PDFDict, reads: Reads): { bytes: 1 | 2; map: Map<number, number>; dflt: number } | null {
  const sub = f.lookup(PDFName.of("Subtype"));
  if (sub === PDFName.of("Type3")) {
    const w = drawnWidths(f, reads);
    return w && { bytes: 1, ...w };
  }
  if (sub !== PDFName.of("Type0")) {
    const w = simpleWidths(f, null, reads);
    return w && { bytes: 1, ...w };
  }
  const kids = f.lookup(PDFName.of("DescendantFonts"));
  const kid = kids instanceof PDFArray ? kids.lookup(0) : undefined;
  if (!(kid instanceof PDFDict) || f.lookup(PDFName.of("Encoding")) !== PDFName.of("Identity-H")) return null;
  const w = cidWidths(kid, reads);
  return w && { bytes: 2, ...w };
}

/** Toutes les polices du document qu'on sait réécrire (pages et formulaires XObject, sans doublon). */
export function docFonts(doc: PDFDocument): DocFont[] {
  const out: DocFont[] = [];
  const seenRes = new Set<PDFObject>();
  const seenFont = new Set<string>();
  const ctx = doc.context;
  const reads = fontReads();
  const walk = (res: PDFObject | undefined, depth: number) => {
    if (!(res instanceof PDFDict) || seenRes.has(res) || depth > 8) return;
    seenRes.add(res);
    const fd = res.lookup(PDFName.of("Font"));
    if (fd instanceof PDFDict)
      for (const [, raw] of fd.entries()) {
        const ref = raw instanceof PDFRef ? raw : ctx.register(raw);
        if (seenFont.has(ref.toString())) continue;
        seenFont.add(ref.toString());
        const f = ctx.lookup(ref);
        if (f instanceof PDFDict) {
          const df = describeFont(f, ref, reads);
          if (df) out.push(df);
        }
      }
    const xo = res.lookup(PDFName.of("XObject"));
    if (xo instanceof PDFDict)
      for (const [, raw] of xo.entries()) {
        const x = ctx.lookup(raw);
        if (x instanceof PDFStream) walk(x.dict.lookup(PDFName.of("Resources")), depth + 1);
      }
  };
  for (const page of doc.getPages()) walk(page.node.Resources(), 0);
  return [...out, ...joinedDrawnFonts(ctx, out)];
}

/** Hauteurs des polices que tout lecteur connaît, quand le PDF ne les donne pas. */
const KNOWN: [RegExp, number, number][] = [
  [/^(Helvetica|Arial)/, 0.718, 0.207],
  [/^Times/, 0.683, 0.217],
  [/^Courier/, 0.629, 0.157],
];

/**
 * Hauteur au-dessus et profondeur sous la ligne de base, comme Poppler les prend pour le cadre d'une ligne : la taille de la
 * police s'en déduit. LibreOffice 7.4 les écrit nulles. Règle pure.
 */
export function lineHeight(name: string, ascent: number | null, descent: number | null) {
  const [, up, down] = KNOWN.find(([is]) => is.test(name)) ?? [null, 0.95, 0.35];
  const given = (v: number | null, dflt: number) => {
    const t = Math.abs(v ?? 0) / 1000;
    return t > 0 && t < 1.9 ? t : dflt;
  };
  return { ascent: Math.min(1.05, given(ascent, up)), descent: Math.min(0.4, given(descent, down)) };
}

/** Taille de la police d'une ligne : tirée de sa hauteur si elle s'accorde à la taille lue (arrondie), sinon celle-ci. */
export function lineSize(height: number, span: number, read: number): number {
  const exact = span > 0 ? Math.round((height / span) * 100) / 100 : 0;
  return Math.abs(exact - read) <= 0.35 + 0.03 * read ? exact : read;
}

/** Familles à empattements, livres et articles faits avec LaTeX compris (Computer Modern : « CMR10 », « SFRM1000 »). */
const SERIF =
  /serif|times|garamond|georgia|playfair|lora|baskerville|didot|bodoni|cambria|caladea|minion|palatino|pagella|termes|century|antiqua|charter|caslon|utopia|nimbusrom|roman|^(CM(R|BX|TI|SL|CSC)|SF(RM|TI|BX|SL|CC)|LM(Roman|R))/i;
export const isSerif = (plain: string) => SERIF.test(plain) && !/sans|gothic/i.test(plain);

/** Nom d'une police. Lettres dessinées (pages imprimées par Chrome) : il n'est que dans sa description. */
export function fontName(f: PDFDict): string {
  const about = f.lookup(PDFName.of("FontDescriptor"));
  const base =
    f.lookup(PDFName.of("BaseFont")) ??
    (about instanceof PDFDict ? about.lookup(PDFName.of("FontName")) : undefined) ??
    f.lookup(PDFName.of("Name"));
  return base instanceof PDFName ? base.decodeText() : "";
}

/** Lettres d'une police et leur code. `simple` : un octet par lettre. */
function codesOf(f: PDFDict, simple: boolean, reads: Reads): FontCodes | null {
  let codes: FontCodes | null = null;
  const tu = f.lookup(PDFName.of("ToUnicode"));
  if (tu instanceof PDFRawStream) {
    try {
      codes = parseToUnicode(Buffer.from(streamBytes(tu)).toString("latin1"), reads);
    } catch {
      codes = null;
    }
  }
  if (!codes && simple) codes = simpleCodes(f, reads);
  // Police simple : un octet par lettre, même quand sa table Unicode en annonce deux (documents faits avec InDesign).
  if (codes && simple && codes.bytes !== 1)
    codes = {
      bytes: 1,
      map: new Map([...codes.map].map(([ch, code]) => [ch, code.slice(-2)])),
      ...(codes.twins ? { twins: new Map([...codes.twins].map(([code, ch]) => [code.slice(-2), ch])) } : {}),
    };
  if (codes && simple && tu instanceof PDFRawStream) {
    const said = new Set([...codes.map.values(), ...(codes.twins?.keys() ?? [])]);
    for (const [ch, code] of simpleCodes(f, reads, true).map)
      if (!said.has(code) && !codes.map.has(ch)) codes.map.set(ch, code);
  }
  return codes;
}

function describeFont(f: PDFDict, ref: PDFRef, reads: Reads): DocFont | null {
  if (reads.left <= 0) return null;
  let desc = f.lookup(PDFName.of("FontDescriptor"));
  const name = fontName(f);
  if (!name) return null;
  const sub = f.lookup(PDFName.of("Subtype"));
  const drawn = sub === PDFName.of("Type3");
  if (drawn) {
    // Entre 500 et 4 096 unités par taille, comme toute police ; sinon la taille ne se lit pas en points.
    const m = f.lookup(PDFName.of("FontMatrix"));
    const unit = m instanceof PDFArray ? (numOf(m.lookup(0)) ?? 0) : 0;
    if (unit < 1 / 4100 || unit > 1 / 490) return null;
  }
  let cid: PDFDict | null = null;
  if (sub instanceof PDFName && sub.asString() === "/Type0") {
    const kids = f.lookup(PDFName.of("DescendantFonts"));
    const kid = kids instanceof PDFArray ? kids.lookup(0) : undefined;
    if (kid instanceof PDFDict) {
      cid = kid;
      desc = kid.lookup(PDFName.of("FontDescriptor"));
    }
  }
  const codes = codesOf(f, !(sub instanceof PDFName && sub.asString() === "/Type0"), reads);
  if (!codes || !codes.map.size) return null;
  const d = desc instanceof PDFDict ? desc : null;
  const flags = numOf(d?.lookup(PDFName.of("Flags"))) ?? 0;
  const weight = numOf(d?.lookup(PDFName.of("FontWeight"))) ?? 0;
  const asc = numOf(d?.lookup(PDFName.of("Ascent")));
  const desc_ = numOf(d?.lookup(PDFName.of("Descent")));
  const plain = name.replace(/^[A-Z]{6}\+/, "");
  return {
    name,
    ref,
    codes,
    ...lineHeight(name, asc, desc_),
    serif: isSerif(plain) || ((flags & 2) !== 0 && !/sans|gothic/i.test(plain)),
    bold: weight >= 600 || /bold|black|heavy|semibold|demi/i.test(plain) || (flags & 0x40000) !== 0,
    italic: (flags & 64) !== 0 || /ital|obliq/i.test(plain),
    drawn,
    widths: cid ? cidWidths(cid, reads) : drawn ? drawnWidths(f, reads) : simpleWidths(f, d, reads),
  };
}

/**
 * La police du document portant ce nom : d'abord celle qui sait écrire le nouveau texte (un export peut ranger un
 * sous-ensemble différent de la même police sur chaque page), puis celle qui écrit le texte d'origine.
 */
export function findDocFont(fonts: DocFont[], name: string, original: string, text = ""): DocFont | null {
  const same = fonts.filter((f) => f.name === name);
  const fits = (f: DocFont, t: string) => !encodeWith(f.codes, t).missing.length;
  return (
    (text ? same.find((f) => fits(f, text) && fits(f, original)) : undefined) ??
    (text ? same.find((f) => fits(f, text)) : undefined) ??
    same.find((f) => fits(f, original)) ??
    same.findLast((f) => f.drawn) ??
    same[0] ??
    null
  );
}

// ————————————————————————————————————————— police de remplacement —————————————————————————————————————————

const LIBERATION = "/usr/share/fonts/truetype/liberation";

/** « ABCDEF+PlayfairDisplay-BoldItalic » → « Playfair Display ». Règle pure. */
export function familyOf(name: string): string {
  const plain = name.replace(/^[A-Z]{6}\+/, "").replace(/,.*$/, "");
  const fam = plain.split("-")[0]!.replace(/(MT|PS|Std|Pro)$/, "");
  return fam.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}

/** Polices libres dont chaque lettre a la largeur de celle d'Office : la ligne garde son allure et sa longueur. */
const TWINS: Record<string, string> = {
  Calibri: "Carlito",
  Cambria: "Caladea",
  Arial: "Liberation Sans",
  "Times New Roman": "Liberation Serif",
  "Courier New": "Liberation Mono",
};

/** Police complète installée sur le serveur : même famille si possible, sinon la plus proche. */
export async function fallbackFont(
  dir: string,
  f: Pick<DocFont, "name" | "serif" | "bold" | "italic">,
): Promise<{ file: string; label: string; sameFamily: boolean }> {
  const own = familyOf(f.name);
  const twin = TWINS[fontOf(f.name).font];
  const style = f.bold && f.italic ? "Bold Italic" : f.bold ? "Bold" : f.italic ? "Italic" : "Regular";
  for (const family of twin && twin !== own ? [own, twin] : [own]) {
    const r = await runEngine("fc-match", ["-f", "%{family[0]}\t%{file}", `${family}:style=${style}`], {
      cwd: dir,
    }).catch(() => null);
    if (!r || r.code !== 0) continue;
    const [fam, file] = r.stdout.toString("utf8").split("\t");
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (fam && file && norm(fam) === norm(family) && /\.(ttf|otf)$/i.test(file) && existsSync(file))
      return family === own
        ? { file, label: `${fam} (installée sur le serveur)`, sameFamily: true }
        : { file, label: fam, sameFamily: false };
  }
  const kind = f.serif ? "Serif" : "Sans";
  const suffix = f.bold && f.italic ? "BoldItalic" : f.bold ? "Bold" : f.italic ? "Italic" : "Regular";
  return { file: join(LIBERATION, `Liberation${kind}-${suffix}.ttf`), label: `Liberation ${kind}`, sameFamily: false };
}

export type FontVerdict =
  { mode: "meme"; police: string } | { mode: "famille" | "proche"; police: string; manquantes: string[] };

/** Comment cette ligne sera réécrite : même police du PDF, même famille installée, ou police proche. */
export async function fontVerdict(dir: string, fonts: DocFont[], name: string, original: string, text: string) {
  const f = findDocFont(fonts, name, original, text);
  const label = familyOf(name) || name;
  if (f) {
    const { missing } = encodeWith(f.codes, text);
    if (!missing.length) return { verdict: { mode: "meme", police: label } as FontVerdict, font: f, fallback: null };
  }
  const missing = f ? encodeWith(f.codes, text).missing : [...new Set(text)];
  const fb = await fallbackFont(
    dir,
    f ?? {
      name,
      serif: isSerif(name.replace(/^[A-Z]{6}\+/, "")),
      bold: /bold/i.test(name),
      italic: /ital|obliq/i.test(name),
    },
  );
  return {
    verdict: { mode: fb.sameFamily ? "famille" : "proche", police: fb.label, manquantes: missing } as FontVerdict,
    font: f,
    fallback: fb,
  };
}

/** Copie du PDF sans aucun texte (fond, images, ornements intacts) : sert à recouvrir les lignes réécrites. */
export async function textFreeCopy(dir: string, path: string): Promise<Uint8Array> {
  const out = join(dir, "sans-texte.pdf");
  const r = await runEngine(
    "gs",
    [
      "-q",
      "-dNOPAUSE",
      "-dBATCH",
      "-dSAFER",
      "-sDEVICE=pdfwrite",
      "-dFILTERTEXT",
      "-dAutoRotatePages=/None",
      "-dPassThroughJPEGImages=true",
      "-dPassThroughJPXImages=true",
      "-dDownsampleColorImages=false",
      "-dDownsampleGrayImages=false",
      "-dDownsampleMonoImages=false",
      `-sOutputFile=${out}`,
      path,
    ],
    { cwd: dir },
  );
  if (r.code !== 0)
    throw new PdfEngineError("Le fond de la page n'a pas pu être préparé : essayez d'abord « Réparer ».");
  return readFile(out);
}

/** Vérification avant l'enregistrement : quelle police écrira cette ligne (rien n'est modifié). */
export async function checkTextEdit(
  f: InputFile,
  line: { font: string; original: string; text: string },
): Promise<FontVerdict> {
  const text = line.text.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return { mode: "meme", police: familyOf(line.font) || line.font };
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const p = await preparePdf(dir, 0, f);
        const bytes = await readFile(p.path);
        const doc = await openPdf(bytes, { updateMetadata: false }).catch((e: unknown) => {
          if (e instanceof PdfEngineError) throw new PdfEngineError("Ce PDF est trop lourd à ouvrir dans l'éditeur.");
          throw new PdfEngineError(
            "Ce PDF a une structure que l'éditeur ne sait pas lire : essayez d'abord « Réparer ».",
          );
        });
        return (await fontVerdict(dir, docFonts(doc), line.font.slice(0, 200), line.original.slice(0, 2000), text))
          .verdict;
      }),
    "court",
  );
}
