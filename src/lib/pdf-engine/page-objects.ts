/**
 * AltairPDF, « Modifier » : images déjà présentes sur une page (chantier 20 ; champs de formulaire : `form-fields.ts`). Serveur seulement.
 *
 * Une image de PDF est posée par une instruction (`/Nom Do`) dans un repère. On lit le contenu de la page mot à mot pour
 * retrouver chaque pose et son cadre, puis on réécrit seulement l'instruction concernée : le reste de la page n'est pas
 * touché, octet pour octet. Une image retirée quitte vraiment le fichier (réécriture qpdf ensuite).
 */
import { groupBy, pushTo } from "@/lib/cache/memo";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFHexString,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFPage,
} from "pdf-lib";
import type { EmbeddedImage } from "./helpers";
import { toPdfPoint } from "./annotate";
import { PdfEngineError } from "./exec";
import { pageView, type Box } from "./geometry";
import { CONTENT_MAX_BYTES, contentBytes } from "./stream-bytes";
import {
  ID,
  WS,
  bounds,
  framed,
  invert,
  mul,
  numbers,
  operators,
  overlap,
  type Matrix,
  type Operator,
  type Rect,
} from "./page-operators";
import { clipFollower, statesAt, type Clip, type PageState } from "./page-state";
import { baseOf, fontName, fontReads, glyphWidths, type Word } from "./text-edit";

export interface Placement {
  name: string;
  /** Position de l'instruction `/Nom Do` dans le contenu. */
  start: number;
  end: number;
  ctm: Matrix;
  /** Cadre de ce découpage, absent sans découpage. */
  clip?: Clip;
  /** Couleur de remplissage à cet endroit, telle qu'écrite : un masque se peint avec. Absente si rien ne l'a réglée. */
  fill?: string;
  /** Image écrite dans le contenu même (« BI … ID … EI »), et non rangée à part sous un nom. */
  inline?: { mask: boolean };
}

/** Longueur d'une instruction de couleur, au plus. */
const MOST_COLOR = 500;
/** Images écrites sur place suivies dans un contenu, au plus : certains logiciels écrivent ainsi chaque lettre d'une page. */
const MOST_INLINE = 2_000;
/** Réglages d'une image écrite sur place, noms courts ou longs. */
function inlineLook(args: Operator["args"]): NonNullable<Placement["inline"]> {
  const at = args.findIndex((a) => a.s === "/IM" || a.s === "/ImageMask");
  return { mask: at >= 0 && args[at + 1]?.s === "true" };
}

/**
 * Poses d'objets d'un contenu de page, avec leur repère ; `inline` : images écrites dans le contenu même. `depth` = sauvegardes
 * restées ouvertes. Règle pure.
 */
export function scanPlacements(b: Uint8Array): { items: Placement[]; inline: Placement[]; depth: number } {
  const items: Placement[] = [];
  const inline: Placement[] = [];
  type Paint = { space?: Operator; color?: Operator };
  const stack: { ctm: Matrix; clip: Clip; paint: Paint }[] = [];
  const cutting = clipFollower();
  let ctm = ID;
  let clip: Clip;
  let paint: Paint = {};
  // Écrite seulement là où une image est posée : une page change de couleur bien plus souvent.
  const filled = () => {
    const parts = [paint.space, paint.color].flatMap((o) => (o ? [b.subarray(o.start, o.end)] : []));
    if (!parts.length || parts.some((p) => p.length > MOST_COLOR)) return undefined;
    return parts.map((p) => Buffer.from(p).toString("latin1")).join(" ");
  };
  let from = 0;
  let look: Placement["inline"];
  for (const o of operators(b)) {
    clip = cutting(o, ctm, clip);
    if (o.name === "q") stack.push({ ctm, clip, paint });
    else if (o.name === "Q") {
      const top = stack.pop();
      if (top) ({ ctm, clip, paint } = top);
    } else if (o.name === "cm") {
      const m = numbers(o, 6);
      if (m) ctm = mul(m as Matrix, ctm);
    } else if (o.name === "Do") {
      const name = o.args.at(-1);
      if (name?.s.startsWith("/"))
        items.push({ name: name.s.slice(1), start: name.at, end: o.end, ctm, clip, fill: filled() });
    } else if (o.name === "g" || o.name === "rg" || o.name === "k") paint = { color: o };
    else if (o.name === "cs") paint = { space: o };
    else if (o.name === "sc" || o.name === "scn") paint = { space: paint.space, color: o };
    else if (o.name === "BI") from = o.start;
    else if (o.name === "ID") look = inlineLook(o.args);
    else if (o.name === "EI" && inline.length < MOST_INLINE)
      inline.push({ name: "", start: from, end: o.end, ctm, clip, fill: filled(), inline: look });
  }
  return { items, inline, depth: stack.length };
}

export interface TextShow {
  start: number;
  end: number;
  /** Départ du texte en points PDF. */
  x: number;
  y: number;
  /** Instruction à laisser à la place si le texte est retiré (passage à la ligne de `'` et `"`). */
  leave: string;
  /** Points PDF pour une avance de 1 : taille, étirement et repère compris. */
  em: number;
  /** Nom de la police dans la page (« F1 »). */
  font: string;
  /** Lettres et espacements du texte, dans l'ordre ; null si les chasses de la police sont inconnues. */
  parts: (Glyph | { kern: number })[] | null;
}
interface Glyph {
  hex: string;
  /** Milieu de la lettre, sur sa ligne de base, en points PDF. */
  x: number;
  y: number;
  /** Espacement qui occupe exactement la place de la lettre, si elle est retirée. */
  gap: number;
}
/** Chasses (millièmes de la taille) d'une police de la page. */
export type Widths = { bytes: 1 | 2; map: Map<number, number>; dflt: number };

/** Octets d'un texte écrit « (…) » ou « <…> » à la position `at`. Règle pure. */
export function stringBytes(b: Uint8Array, at: number): number[] {
  const out: number[] = [];
  if (b[at] === 0x3c) {
    let hex = "";
    for (let i = at + 1; i < b.length && b[i] !== 0x3e; i++) if (!WS.has(b[i]!)) hex += String.fromCharCode(b[i]!);
    if (hex.length % 2) hex += "0";
    for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16) || 0);
    return out;
  }
  const escapes: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };
  let level = 0;
  for (let i = at; i < b.length; i++) {
    const c = b[i]!;
    if (c === 0x5c) {
      const next = b[++i] ?? 0;
      if (next >= 0x30 && next <= 0x37) {
        let v = 0;
        let k = 0;
        for (; k < 3 && b[i + k]! >= 0x30 && b[i + k]! <= 0x37; k++) v = v * 8 + b[i + k]! - 0x30;
        i += k - 1;
        out.push(v & 255);
      } else if (next === 13) {
        if (b[i + 1] === 10) i++;
      } else if (next !== 10) out.push(escapes[String.fromCharCode(next)] ?? next);
    } else if (c === 0x28 && level++ === 0) continue;
    else if (c === 0x29 && --level === 0) break;
    else if (c === 13) {
      // Fin de ligne écrite telle quelle dans un texte : elle vaut toujours un seul octet 10.
      if (b[i + 1] === 10) i++;
      out.push(10);
    } else out.push(c);
  }
  return out;
}

/** Lettres suivies une par une dans une page (un journal entier en compte 100 000). */
export const MAX_GLYPHS = 300_000;

/** Réglages du texte au fil d'un contenu de page. */
type TextState = {
  ctm: Matrix;
  lead: number;
  key: string;
  font: Widths | null;
  size: number;
  letter: number;
  word: number;
  stretch: number;
};
/** Interligne, espacements et police ; `false` : l'opérateur règle autre chose. */
function setState(g: TextState, o: Operator, fonts: (name: string) => Widths | null): boolean {
  const one = () => numbers(o, 1)?.[0];
  if (o.name === "TL") g.lead = one() ?? g.lead;
  else if (o.name === "Tc") g.letter = one() ?? g.letter;
  else if (o.name === "Tw") g.word = one() ?? g.word;
  else if (o.name === "Tz") g.stretch = (one() ?? 100) / 100;
  else if (o.name === "Tf") {
    g.key = o.args.at(-2)?.s.slice(1) ?? "";
    g.font = fonts(g.key);
    g.size = one() ?? 0;
  } else return false;
  return true;
}

/** Chaque lettre d'un texte, à sa place, et le point où il s'arrête. */
function lettersOf(
  b: Uint8Array,
  o: Operator,
  g: TextState & { font: Widths },
  start: Matrix,
): [parts: NonNullable<TextShow["parts"]>, end: Matrix] {
  const { font, size } = g;
  let at = start;
  const parts: NonNullable<TextShow["parts"]> = [];
  const shift = (kern: number) => (at = mul([1, 0, 0, 1, (-kern / 1000) * size * g.stretch, 0], at));
  for (const a of o.name === "TJ" ? o.args : o.args.slice(-1)) {
    if (a.s !== "()" && a.s !== "<>") {
      const kern = Number(a.s) || 0;
      parts.push({ kern });
      shift(kern);
      continue;
    }
    const codes = stringBytes(b, a.at);
    for (let i = 0; i + font.bytes <= codes.length; i += font.bytes) {
      const code = font.bytes === 2 ? codes[i]! * 256 + codes[i + 1]! : codes[i]!;
      const width = font.map.get(code) ?? font.dflt;
      const space = font.bytes === 1 && code === 32 ? g.word : 0;
      const middle = mul([1, 0, 0, 1, (width / 2000) * size * g.stretch, 0], mul(at, g.ctm));
      const gap = -width - ((g.letter + space) * 1000) / size;
      parts.push({ hex: code.toString(16).padStart(font.bytes * 2, "0"), x: middle[4], y: middle[5], gap });
      shift(gap);
    }
  }
  return [parts, at];
}

/**
 * Textes écrits par un contenu de page, avec leur point de départ. `fonts` : chasses de chaque police de la page, pour
 * suivre aussi chaque lettre, jusqu'à `MAX_GLYPHS` : un petit fichier peut en cacher des millions (C13-114). Règle pure.
 */
export function scanShows(b: Uint8Array, fonts: (name: string) => Widths | null = () => null): TextShow[] {
  const out: TextShow[] = [];
  let left = MAX_GLYPHS;
  const start: TextState = { ctm: ID, lead: 0, key: "", font: null, size: 0, letter: 0, word: 0, stretch: 1 };
  const stack: TextState[] = [];
  let g = { ...start };
  let line = ID;
  let at = ID;
  const down = (x: number, y: number) => (at = line = mul([1, 0, 0, 1, x, y], line));
  for (const o of operators(b)) {
    if (o.name === "q") stack.push({ ...g });
    else if (o.name === "Q") g = stack.pop() ?? g;
    else if (o.name === "cm") {
      const m = numbers(o, 6);
      if (m) g.ctm = mul(m as Matrix, g.ctm);
    } else if (o.name === "BT") at = line = ID;
    else if (o.name === "Tm") at = line = (numbers(o, 6) as Matrix | null) ?? line;
    else if (setState(g, o, fonts)) continue;
    else if (o.name === "Td" || o.name === "TD") {
      const two = numbers(o, 2);
      if (!two) continue;
      if (o.name === "TD") g.lead = -two[1]!;
      down(two[0]!, two[1]!);
    } else if (o.name === "T*") down(0, -g.lead);
    else if (["Tj", "TJ", "'", '"'].includes(o.name)) {
      const next = o.name === "'" || o.name === '"';
      let leave = next ? "T*" : "";
      if (o.name === '"' && o.args.length === 3) {
        const [word, letter] = [Number(o.args[0]!.s), Number(o.args[1]!.s)];
        if (Number.isFinite(word) && Number.isFinite(letter)) {
          Object.assign(g, { word, letter });
          leave = `${word} Tw ${letter} Tc T*`;
        }
      }
      if (next) down(0, -g.lead);
      const from = mul(at, g.ctm);
      const { font, size } = g;
      let parts: TextShow["parts"] = null;
      if (font && size && (left -= Math.ceil((o.end - o.start) / 2)) > 0) {
        [parts, at] = lettersOf(b, o, { ...g, font }, at);
      }
      const em = size * g.stretch * Math.hypot(from[0], from[1]);
      out.push({ start: o.start, end: o.end, x: from[4], y: from[5], leave, em, font: g.key, parts });
    }
  }
  return out;
}

type Parts = NonNullable<TextShow["parts"]>;
/**
 * Même texte dont chaque lettre avance de `by` millièmes de sa taille ; ce qui vient après, dans la page, ne bouge pas.
 * Règle pure.
 */
export function showMoved(parts: Parts, by: (p: Parts[number]) => number): string {
  const moved: Parts = [];
  let on = 0;
  for (const p of parts) {
    const want = "hex" in p ? by(p) : on;
    if (want !== on) moved.push({ kern: on - want });
    on = want;
    moved.push(p);
  }
  if (on) moved.push({ kern: on });
  return showWithout(moved, new Set());
}

/** Même texte sans les lettres de `gone`, chaque lettre retirée laissant exactement sa place. Règle pure. */
export function showWithout(parts: Parts, gone: Set<unknown>): string {
  let body = "";
  let hex = "";
  let kern = 0;
  const flush = () => {
    if (hex) body += `<${hex}>`;
    if (kern) body += ` ${Number(kern.toFixed(3))} `;
    hex = "";
    kern = 0;
  };
  for (const p of parts) {
    if ("kern" in p) kern += p.kern;
    else if (gone.has(p)) kern += p.gap;
    else {
      if (kern) flush();
      hex += p.hex;
    }
  }
  flush();
  return `[${body}] TJ`;
}

/** Contenu décompressé d'une page (plusieurs morceaux possibles). */
export function pageContentBytes(page: PDFPage): Uint8Array {
  const c = page.node.Contents();
  const streams = c instanceof PDFArray ? c.asArray().map((r) => page.doc.context.lookup(r)) : c ? [c] : [];
  // Le plafond vaut pour toute la page, même si elle cite cent fois le même morceau.
  let left = CONTENT_MAX_BYTES;
  const parts = streams.flatMap((s) => {
    const part = s instanceof PDFRawStream ? contentBytes(s, left) : s instanceof PDFStream ? s.getContents() : null;
    left -= part?.length ?? 0;
    return part ? [part] : [];
  });
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length + 1, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
    out[at++] = 10;
  }
  return out;
}

const X = PDFName.of("XObject");
const R = PDFName.of("Resources");
export const isType = (o: unknown, t: string): o is PDFStream =>
  o instanceof PDFStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of(t);

/** Contenu d'un bloc réutilisable du PDF (Form XObject) ; vide s'il est illisible. */
export function blockContent(o: PDFStream): Uint8Array {
  try {
    return o instanceof PDFRawStream ? contentBytes(o) : o.getContents();
  } catch (e) {
    // Trop lourd : le dire. Le rendre vide effacerait le bloc du fichier produit.
    if (e instanceof PdfEngineError) throw e;
    return new Uint8Array();
  }
}

/** Cadre visible de la page (null : toute la page) ; `sure` : faux si un découpage n'est pas un rectangle droit. */
interface Sight {
  view: Rect | null;
  sure: boolean;
}
/** Le cadre `t` y tient-il en entier, à un point près ? */
const holds = (view: Rect | null, t: Rect) => {
  const seen = view ? overlap(t, view) : t;
  return seen.w >= t.w - 1 && seen.h >= t.h - 1;
};
/** Ce que l'on voit de l'image, dans la page. */
const seenOf = (p: Pick<Spot, "ctm" | "sight">) => both(framed(p.ctm), p.sight.view)!;
/** Repère sans penché : un rectangle droit y reste droit. */
const upright = (m: Matrix) => Math.abs(m[0] * m[1]) + Math.abs(m[2] * m[3]) < 1e-6;
const both = (a: Rect | null, b: Rect | null) => (a && b ? overlap(a, b) : (a ?? b));

/** Image posée sur la page, directement ou dans un bloc. `ctm` : repère de la page, blocs compris. */
interface Spot extends Placement {
  /** Blocs traversés, du plus grand au plus petit ; vide si l'image est posée directement sur la page. */
  path: Placement[];
  /** Ce qui se voit là où l'image est posée, découpages compris, et là où est posé le bloc qui la contient. */
  sight: Sight;
  around: Sight;
  /** Cadre du découpage fait dans le contenu même où l'image est posée. */
  cut: Rect | null;
  /** Repère de ce contenu dans la page. */
  base: Matrix;
  /** Bloc où la couleur de remplissage est réglée : 0 = la page, 1 = le premier bloc de `path`… */
  fillAt: number;
  /** L'image elle-même (sa référence, si elle en a une). */
  image?: PDFObject;
}

/** Part de la page qu'une image de fond couvre au moins. */
export const FULL_PAGE = 0.8;
const MAX_BLOCK_DEPTH = 5;
const MAX_BLOCKS = 500;

/** Images de la page : d'abord celles posées directement, puis celles rangées dans des blocs, toujours dans le même ordre. */
function imageSpots(page: PDFPage, bytes: Uint8Array): Spot[] {
  const own: Spot[] = [];
  const inner: Spot[] = [];
  const scans = new Map<PDFStream, ReturnType<typeof scanPlacements>>();
  let blocks = 0;
  const visit = (
    { items, inline }: ReturnType<typeof scanPlacements>,
    res: PDFDict | undefined,
    base: Matrix,
    up: Omit<Spot, keyof Placement | "sight" | "cut" | "base"> & Pick<Placement, "fill">,
  ) => {
    const x = res?.lookupMaybe(X, PDFDict);
    for (const one of [...(x ? items : []), ...inline]) {
      const o = one.inline ? undefined : x?.lookup(PDFName.of(one.name));
      const ctm = mul(one.ctm, base);
      // Un bloc qui ne règle pas sa couleur garde celle de l'endroit où il est posé.
      const p = one.fill === undefined ? { ...one, fill: up.fill } : one;
      const cut = one.clip
        ? framed(base, one.clip.x, one.clip.y, one.clip.x + one.clip.w, one.clip.y + one.clip.h)
        : null;
      const straight = !one.clip || (upright(base) && !one.clip.odd);
      const sight = { view: both(up.around.view, cut), sure: up.around.sure && straight };
      const fillAt = one.fill === undefined ? up.fillAt : up.path.length;
      if (one.inline || isType(o, "Image")) {
        const seen = up.around.view && overlap(framed(ctm), up.around.view);
        if (!invert(ctm) || (seen && (seen.w <= 0 || seen.h <= 0))) continue;
        (up.path.length ? inner : own).push({
          ...up,
          ...p,
          sight,
          cut,
          base,
          fillAt,
          ctm,
          image: o && x?.get(PDFName.of(p.name)),
        });
      } else if (isType(o, "Form") && up.path.length < MAX_BLOCK_DEPTH && blocks++ < MAX_BLOCKS) {
        const list = (key: string) =>
          o.dict
            .lookupMaybe(PDFName.of(key), PDFArray)
            ?.asArray()
            .map((v) => Number(String(page.doc.context.lookup(v)))) ?? [];
        const m = list("Matrix");
        const inside = m.length === 6 && m.every(Number.isFinite) ? mul(m as Matrix, ctm) : ctm;
        const b = list("BBox");
        const box = b.length === 4 && b.every(Number.isFinite) ? framed(inside, b[0], b[1], b[2], b[3]) : null;
        if (!scans.has(o)) scans.set(o, scanPlacements(blockContent(o)));
        visit(scans.get(o)!, o.dict.lookupMaybe(R, PDFDict) ?? res, inside, {
          path: [...up.path, one],
          fill: p.fill,
          fillAt,
          around: { view: both(sight.view, box), sure: sight.sure && (!box || upright(inside)) },
        });
      }
    }
  };
  visit(scanPlacements(bytes), page.node.Resources(), ID, {
    path: [],
    around: { view: null, sure: true },
    fillAt: 0,
  });
  return [...own, ...inner];
}

/** Point du PDF → fraction de la page affichée (inverse de `toPdfPoint`). Règle pure. */
export function toShownPoint(x: number, y: number, box: Box, rot: number): [number, number] {
  const u = (x - box.x) / box.width;
  const v = (y - box.y) / box.height;
  return rot === 90 ? [v, u] : rot === 180 ? [1 - u, v] : rot === 270 ? [1 - v, 1 - u] : [u, 1 - v];
}

export interface PageImage {
  /** Rang de l'image parmi celles de la page. */
  k: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Première image qui remplit la page, ou presque : son fond. */
export function fullPageImage(page: PDFPage): { image: PDFRef; ctm: Matrix } | null {
  const { box } = pageView(page);
  const paper: Rect = { x: box.x, y: box.y, w: box.width, h: box.height };
  for (const { ctm, image } of imageSpots(page, pageContentBytes(page))) {
    const seen = overlap(framed(ctm), paper);
    if (image instanceof PDFRef && seen.w > 0 && seen.h > 0 && seen.w * seen.h >= FULL_PAGE * paper.w * paper.h)
      return { image, ctm };
  }
  return null;
}

/** Images de la page que l'on peut déplacer, remplacer ou retirer, avec leur cadre affiché. */
export function listImages(page: PDFPage): PageImage[] {
  const { box, rot } = pageView(page);
  return imageSpots(page, pageContentBytes(page)).flatMap((p, k) => {
    // Une image rognée par un découpage se saisit par sa partie visible.
    const v = seenOf(p);
    const corner = (x: number, y: number) => toShownPoint(x, y, box, rot);
    const b =
      v.w > 0 && v.h > 0 ? bounds([corner(v.x, v.y), corner(v.x + v.w, v.y + v.h)]) : { x: 0, y: 0, w: 0, h: 0 };
    // Traits et points faits d'une image, ou image hors de la page : rien à saisir à l'écran.
    if (b.w < 0.01 || b.h < 0.01 || b.x > 0.99 || b.y > 0.99 || b.x + b.w < 0.01 || b.y + b.h < 0.01) return [];
    return [{ k, ...b }];
  });
}

type FracBox = { x: number; y: number; w: number; h: number };
export type ImageChange = FracBox & {
  /** Image existante visée, ou null pour un ajout. */
  k: number | null;
  /** Nouvelle image, déjà incorporée au document. */
  image?: EmbeddedImage;
  remove?: boolean;
};

/** Repère qui pose une image droite, telle qu'on la voit, dans un cadre de la page affichée. */
function uprightIn(page: PDFPage, f: FracBox): Matrix {
  const { box, rot } = pageView(page);
  const at = (x: number, y: number) => toPdfPoint(x, y, box, rot);
  const [o, r, t] = [at(f.x, f.y + f.h), at(f.x + f.w, f.y + f.h), at(f.x, f.y)];
  return [r.x - o.x, r.y - o.y, t.x - o.x, t.y - o.y, o.x, o.y];
}

/** Plus grand cadre aux proportions de l'image, centré dans `f` : une image remplacée n'est jamais déformée. */
export function containBox(f: FracBox, image: { width: number; height: number }, shown: { w: number; h: number }) {
  const want = image.width / image.height;
  const have = (f.w * shown.w) / (f.h * shown.h);
  const w = want < have ? (f.w * want) / have : f.w;
  const h = want > have ? (f.h * have) / want : f.h;
  return { x: f.x + (f.w - w) / 2, y: f.y + (f.h - h) / 2, w, h };
}

export const op = (m: Matrix) => `${m.map((v) => (Math.abs(v) < 1e-6 ? "0" : v.toFixed(5))).join(" ")} cm`;

const latin = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 255);

/** Remplace des morceaux d'un contenu ; tout le reste est gardé octet pour octet. */
export function replaceParts(bytes: Uint8Array, cuts: { start: number; end: number; text: string }[]): Buffer {
  const chunks: Uint8Array[] = [];
  let at = 0;
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    chunks.push(bytes.subarray(at, c.start), latin(c.text));
    at = c.end;
  }
  return Buffer.concat([...chunks, bytes.subarray(at)]);
}

/** Chasses des polices d'une page, lues une fois chacune. */
export function pageWidths(page: PDFPage): (name: string) => Widths | null {
  const dict = page.node.Resources()?.lookupMaybe(PDFName.of("Font"), PDFDict);
  const known = new Map<string, Widths | null>();
  const reads = fontReads();
  return (name) => {
    if (!known.has(name)) {
      const f = dict?.lookup(PDFName.of(name));
      known.set(name, f instanceof PDFDict ? glyphWidths(f, reads) : null);
    }
    return known.get(name)!;
  };
}
export interface DrawnLook {
  size: number;
  base: number;
  font: string;
}

/** Lettres comparées aux cadres d'une page, au plus : au-delà, les cadres restants gardent ce que Poppler en dit. */
const MOST_COMPARED = 30_000_000;

/**
 * Lettres dessinées (Type 3) : taille en points, ligne de base (fraction de la page affichée) et nom de la police de chaque cadre, tels que la page les écrit ; null pour
 * un cadre écrit autrement. Le Poppler du serveur ne lit ni l'un ni l'autre : il annonce « Times » et devine la taille.
 */
export function drawnLooks(page: PDFPage, boxes: FracBox[]): (DrawnLook | null)[] {
  const dict = page.node.Resources()?.lookupMaybe(PDFName.of("Font"), PDFDict);
  const names = new Map<string, string>();
  for (const [key] of dict?.entries() ?? []) {
    const f = dict!.lookup(key);
    if (f instanceof PDFDict && f.lookup(PDFName.of("Subtype")) === PDFName.of("Type3"))
      names.set(key.asString().slice(1), fontName(f));
  }
  if (!names.size) return boxes.map(() => null);
  const { box, rot, shown } = pageView(page);
  const my = 1 / shown.h;
  const counts = boxes.map(() => new Map<string, DrawnLook & { n: number }>());
  let left = MOST_COMPARED;
  for (const { parts, em, font: key } of scanShows(pageContentBytes(page), pageWidths(page))) {
    const font = names.get(key);
    if (font === undefined) continue;
    for (const p of parts ?? []) {
      if (!("hex" in p) || (left -= boxes.length) < 0) continue;
      const [x, y] = toShownPoint(p.x, p.y, box, rot);
      const look = `${em} ${font} ${y.toFixed(4)}`;
      boxes.forEach((l, i) => {
        if (x > l.x && x < l.x + l.w && y > l.y - my && y < l.y + l.h + my)
          counts[i]!.set(look, { size: em, base: y, font, n: (counts[i]!.get(look)?.n ?? 0) + 1 });
      });
    }
  }
  // Des cadres hauts se chevauchent d'une ligne à l'autre : la bonne écriture est celle de leur propre ligne de base.
  return counts.map((c, i) => {
    const base = baseOf({ y0: boxes[i]!.y, y1: boxes[i]!.y + boxes[i]!.h });
    const away = (l: DrawnLook) => Math.round(Math.abs(l.base - base) * shown.h);
    return [...c.values()].sort((a, b) => away(a) - away(b) || b.n - a.n)[0] ?? null;
  });
}

/** Emplois de chaque code d'une police : dans la ligne réécrite, et dans toute la page. */
export interface CodeUse {
  line: Map<string, number>;
  page: Map<string, number>;
}
/**
 * Codes que la page emploie dans la police `f` de chaque ligne : une police peut avoir deux signes pour une même lettre (petite
 * capitale, chiffre ancien), et la ligne réécrite doit reprendre les siens.
 */
export function usedCodes(page: PDFPage, lines: (FracBox & { f: string })[]): CodeUse[] {
  const dict = page.node.Resources()?.lookupMaybe(PDFName.of("Font"), PDFDict);
  const names = new Map<string, string>();
  for (const [key] of dict?.entries() ?? []) {
    const f = dict!.lookup(key);
    if (f instanceof PDFDict) names.set(key.asString().slice(1), fontName(f));
  }
  const { box, rot } = pageView(page);
  const byFont = new Map(lines.map((l) => [l.f, new Map<string, number>()]));
  const uses = lines.map((l) => ({ line: new Map<string, number>(), page: byFont.get(l.f)! }));
  const add = (m: Map<string, number>, code: string) => m.set(code, (m.get(code) ?? 0) + 1);
  let left = MOST_COMPARED;
  for (const { parts, font: key } of scanShows(pageContentBytes(page), pageWidths(page))) {
    const all = byFont.get(names.get(key) ?? "");
    if (!all) continue;
    for (const p of parts ?? []) {
      if (!("hex" in p) || (left -= lines.length) < 0) continue;
      const code = p.hex.toUpperCase();
      add(all, code);
      const [x, y] = toShownPoint(p.x, p.y, box, rot);
      lines.forEach((l, i) => {
        if (l.f === names.get(key) && x > l.x && x < l.x + l.w && y > l.y && y < l.y + l.h) add(uses[i]!.line, code);
      });
    }
  }
  return uses;
}

/** Mots de la page, chacun avec le nom de sa police et son vrai cadre quand ses lettres sont dessinées. */
export const namedWords =
  (page: PDFPage) =>
  (words: Word[]): Word[] => {
    const looks = drawnLooks(
      page,
      words.map((w) => ({ x: w.x0, y: w.y0, w: w.x1 - w.x0, h: w.y1 - w.y0 })),
    );
    const { h } = pageView(page).shown;
    return words.map((w, i) => {
      const look = looks[i];
      if (!look?.font) return w;
      // Cadre ramené à la hauteur des lettres : celui de Poppler déborde parfois sur les lignes voisines.
      const size = look.size / h;
      return { ...w, f: look.font, y0: look.base - 0.9 * size, y1: look.base + 0.33 * size };
    });
  };
export function setContent(page: PDFPage, bytes: Uint8Array, cuts: { start: number; end: number; text: string }[]) {
  const body = replaceParts(bytes, cuts);
  page.node.set(PDFName.of("Contents"), page.doc.context.register(page.doc.context.flateStream(body)));
}

/**
 * Passages balisés (`BDC` … `EMC`) d'où part un des morceaux `cuts`, rangés par place : leurs numéros dans les repères de lecture, et
 * leur balise récrite sans le texte de remplacement qu'elle porte (lu à voix haute, il dirait encore l'ancien texte). Règle pure.
 */
export function marksAround(b: Uint8Array, cuts: { start: number }[]) {
  const ids = new Set<number>();
  const names = new Set<string>();
  const tags: { start: number; end: number; text: string }[] = [];
  const open: { from: Operator; seen: boolean }[] = [];
  let next = 0;
  for (const o of operators(b)) {
    if (next >= cuts.length) break;
    if (o.name === "BDC" || o.name === "BMC") open.push({ from: o, seen: false });
    else if (o.name === "EMC") open.pop();
    if (o.start < cuts[next]!.start) continue;
    next++;
    // Un passage déjà vu l'est avec tous ceux qui le contiennent.
    for (let i = open.length - 1; i >= 0 && !open[i]!.seen; i--) {
      const { from } = open[i]!;
      open[i]!.seen = true;
      if (from.name !== "BDC") continue;
      const raw = Buffer.from(b.subarray(from.start, from.end)).toString("latin1");
      const id = /\/MCID\s*(\d+)/.exec(raw)?.[1];
      if (id) ids.add(Number(id));
      const last = from.args.at(-1)?.s ?? "";
      if (!raw.includes("<<") && last.startsWith("/")) names.add(last.slice(1));
      if (/\/(?:ActualText|Alt|E)\s*[(<]/.test(raw)) {
        const tag = from.args[0]?.s.startsWith("/") ? from.args[0].s : "/Span";
        tags.push({ start: from.start, end: from.end, text: ` ${tag} ${id ? `<</MCID ${id}>> BDC` : "BMC"} ` });
      }
    }
  }
  return { ids, names, tags };
}

/** Marge d'une ombre autour de son texte, et sa hauteur, au plus, en corps du texte. */
const SHADOW_EDGE = 1.6;
const SHADOW_TALL = 3.5;
const isSpace = (p: Glyph) => /^(?:00)?20$/.test(p.hex);

/**
 * Part touchée de l'image `frame`, si elle est l'ombre du texte écrit juste après elle : elle le contient et le serre de tous les côtés.
 * `gone` : lettres retirées ou déplacées de chaque morceau. De gauche à droite, en fraction de l'image : [0, 1] si tout le texte est
 * touché ; null si ce n'est pas une ombre, ou si les lettres touchées ne sont pas toutes au début ou toutes à la fin. Règle pure.
 */
export function shadowPart(
  frame: { x0: number; y0: number; x1: number; y1: number },
  shows: TextShow[],
  gone: ReadonlyMap<TextShow, ReadonlySet<unknown>>,
): [number, number] | null {
  // Bords des lettres touchées, de celles qui restent, et fin du texte avec ses dernières espaces, que l'ombre couvre aussi.
  const [cut, kept] = [
    [Infinity, -Infinity],
    [Infinity, -Infinity],
  ] as [[number, number], [number, number]];
  let [wide, em] = [-Infinity, 0];
  for (const show of shows) {
    if (!show.parts) return null;
    em = Math.max(em, show.em);
    for (const p of show.parts) {
      if (!("hex" in p)) continue;
      wide = Math.max(wide, p.x);
      if (isSpace(p)) continue;
      if (p.y < frame.y0 || p.y > frame.y1) return null;
      const side = gone.get(show)?.has(p) ? cut : kept;
      side[0] = Math.min(side[0], p.x);
      side[1] = Math.max(side[1], p.x);
    }
  }
  const [x0, x1] = [Math.min(cut[0], kept[0]), Math.max(cut[1], kept[1])];
  const hugs =
    x0 > frame.x0 &&
    x1 < frame.x1 &&
    x0 - frame.x0 < SHADOW_EDGE * em &&
    frame.x1 - wide < SHADOW_EDGE * em &&
    frame.y1 - frame.y0 < SHADOW_TALL * em;
  if (!hugs || cut[0] === Infinity) return null;
  if (kept[0] === Infinity) return [0, 1];
  const at = (a: number, b: number) => ((a + b) / 2 - frame.x0) / (frame.x1 - frame.x0);
  if (cut[1] < kept[0]) return [0, at(cut[1], kept[0])];
  return kept[1] < cut[0] ? [at(kept[1], cut[0]), 1] : null;
}

/** Image d'une seule couleur, dont seule la transparence dessine quelque chose : PowerPoint range ainsi l'ombre d'un texte. */
function isFlatImage(o: PDFObject | undefined): boolean {
  if (!(o instanceof PDFRawStream) || !o.dict.has(PDFName.of("SMask"))) return false;
  const [w, h] = ["Width", "Height"].map((k) => o.dict.lookup(PDFName.of(k)));
  return (
    w instanceof PDFNumber && h instanceof PDFNumber && o.contents.length < 0.02 * w.asNumber() * h.asNumber() + 100
  );
}

/** Ombres (des images droites) des textes touchés, avec les morceaux de texte de chacune, et toutes les images posées. */
function shadowsOf(
  page: PDFPage,
  bytes: Uint8Array,
  shows: TextShow[],
  gone: ReadonlyMap<TextShow, ReadonlySet<unknown>>,
) {
  const list = page.node.Resources()?.lookup(X);
  const found: { item: Placement; own: TextShow[]; part: [number, number] }[] = [];
  if (!(list instanceof PDFDict) || !gone.size) return { list: null, items: [], found };
  const { items } = scanPlacements(bytes);
  let at = 0;
  for (const [i, item] of items.entries()) {
    const own: TextShow[] = [];
    const until = items[i + 1]?.start ?? Infinity;
    for (; at < shows.length && shows[at]!.start < until; at++) if (shows[at]!.start > item.end) own.push(shows[at]!);
    const [a, b, c, d, e, f] = item.ctm;
    if (Math.abs(b) + Math.abs(c) > 1e-6 || a <= 0 || !own.some((s) => gone.has(s))) continue;
    const frame = { x0: e, x1: e + a, y0: Math.min(f, f + d), y1: Math.max(f, f + d) };
    const part = shadowPart(frame, own, gone);
    if (part && isFlatImage(list.lookup(PDFName.of(item.name)))) found.push({ item, own, part });
  }
  return { list, items, found };
}

/** Une bande de l'image, de `from` à `to` en fraction de sa largeur, poussée de `step` largeurs. */
const strip = (name: string, [from, to]: [number, number], step = 0) =>
  to - from < 1e-6
    ? " "
    : ` q 1 0 0 1 ${step.toFixed(6)} 0 cm ${from.toFixed(6)} 0 ${(to - from).toFixed(6)} 1 re W n /${name} Do Q `;
const restOf = ([from, to]: [number, number]): [number, number] => (from > 0 ? [0, from] : [to, 1]);

/** Ombres des textes retirés : l'ancien mot se lisait encore en gris derrière le nouveau. */
function dropShadows(...at: Parameters<typeof shadowsOf>) {
  const [page] = at;
  const { list, items, found } = shadowsOf(...at);
  if (!list || !found.length) return [];
  const gone = new Set(found.filter(({ part: [from, to] }) => to - from === 1).map((s) => s.item));
  const stay = new Set(items.filter((i) => !gone.has(i)).map((i) => i.name));
  // L'image quitte aussi le fichier, sauf si une autre page se sert de la même liste.
  if (page.doc.getPages().every((p) => p === page || p.node.Resources()?.lookup(X) !== list))
    for (const { name } of gone) if (!stay.has(name)) list.delete(PDFName.of(name));
  return found.map(({ item, part }) => ({ start: item.start, end: item.end, text: strip(item.name, restOf(part)) }));
}

/**
 * Retire du contenu de la page les lettres écrites dans un des cadres (fractions de la page affichée) ; un texte dont la
 * police ne dit pas ses chasses part en entier, s'il commence dans le cadre. Renvoie le nombre de textes touchés. À vérifier
 * ensuite sur le texte lu. `ids` : numéros des passages touchés dans les repères de lecture. `tight` : lignes serrées.
 */
export function cutText(page: PDFPage, lines: FracBox[], tight = false): { cuts: number; ids: Set<number> } {
  const { box, rot, shown } = pageView(page);
  const bytes = pageContentBytes(page);
  const [mx, my] = [2 / shown.w, 1 / shown.h];
  const inside = (p: { x: number; y: number }, side: number) => {
    const [x, y] = toShownPoint(p.x, p.y, box, rot);
    // Lignes serrées : une lettre de la ligne est écrite dans le bas de son cadre, celles de la ligne du dessus en haut.
    const top = (l: FracBox) => (tight ? l.y + 0.45 * l.h : l.y - my);
    return lines.some((l) => x > l.x - side && x < l.x + l.w + side && y > top(l) && y < l.y + l.h + (tight ? 0 : my));
  };
  const written = scanShows(bytes, pageWidths(page));
  const left = new Map<TextShow, Set<unknown>>();
  const cuts = written.flatMap((show) => {
    const { parts, start, end, leave, ...from } = show;
    if (!parts) return inside(from, mx) ? [{ start, end, text: ` ${leave} ` }] : [];
    const gone = new Set<unknown>(parts.filter((p) => "hex" in p && inside(p, 0)));
    if (gone.size) left.set(show, gone);
    return gone.size ? [{ start, end, text: ` ${leave} ${showWithout(parts, gone)} ` }] : [];
  });
  const { ids, names, tags } = marksAround(bytes, cuts);
  // Balises rangées dans les ressources de la page, sous un nom.
  const props = names.size ? page.node.Resources()?.lookup(PDFName.of("Properties")) : null;
  for (const name of props instanceof PDFDict ? names : []) {
    const own = (props as PDFDict).lookup(PDFName.of(name));
    if (!(own instanceof PDFDict)) continue;
    const id = own.lookup(PDFName.of("MCID"));
    if (id instanceof PDFNumber) ids.add(id.asNumber());
    for (const k of ["ActualText", "Alt", "E"]) own.delete(PDFName.of(k));
  }
  if (cuts.length)
    setContent(
      page,
      bytes,
      [...cuts, ...tags, ...dropShadows(page, bytes, written, left)].sort((a, b) => a.start - b.start),
    );
  return { cuts: cuts.length, ids };
}

/**
 * Pousse de `dx` points, vers la droite de la page affichée, les lettres écrites dans chaque cadre : les mêmes lettres, dans
 * la même police. Renvoie les cadres dont au moins une lettre a bougé. À vérifier ensuite sur le texte lu.
 */
export function pushText<T extends FracBox & { dx: number }>(page: PDFPage, boxes: T[]): Set<T> {
  const { box, rot, shown } = pageView(page);
  const bytes = pageContentBytes(page);
  const my = 1 / shown.h;
  const pushed = new Set<T>();
  // `blank` : le texte peut commencer par une espace, que le cadre des mots ne compte pas.
  const boxAt = (p: { x: number; y: number }, blank = 0) => {
    const [x, y] = toShownPoint(p.x, p.y, box, rot);
    const b = boxes.find(
      (l) => x > l.x - (blank * l.h * shown.h) / shown.w && x < l.x + l.w && y > l.y - my && y < l.y + l.h + my,
    );
    if (b) pushed.add(b);
    return b;
  };
  const written = scanShows(bytes, pageWidths(page));
  const moved = new Map<TextShow, Set<unknown>>();
  const steps = new Map<TextShow, number>();
  const cuts = written.flatMap((show) => {
    const { parts, start, end, leave, em, ...from } = show;
    if (!em) return [];
    if (!parts) {
      // Chasses inconnues (Helvetica du lecteur) : le texte entier avance, puis l'avance est rendue.
      const b = leave.includes("Tw") ? undefined : boxAt(from, 0.4);
      if (!b) return [];
      const kern = (by: number) => `[${((by * 1000) / em).toFixed(3)}] TJ`;
      const show = Buffer.from(bytes.subarray(start, end)).toString("latin1").replace(/'$/, "Tj");
      return [{ start, end, text: ` ${leave} ${kern(-b.dx)} ${show} ${kern(b.dx)} ` }];
    }
    const own = new Set<unknown>();
    const text = showMoved(parts, (p) => {
      if (!("hex" in p)) return 0;
      const b = boxAt(p);
      if (!b) return 0;
      own.add(p);
      steps.set(show, b.dx);
      return (b.dx * 1000) / em;
    });
    if (own.size) moved.set(show, own);
    return own.size ? [{ start, end, text: ` ${leave} ${text} ` }] : [];
  });
  // L'ombre d'un texte poussé le suit. Page tournée : elle reste, la poussée n'y est pas horizontale.
  const shadows = rot % 360 ? [] : shadowsOf(page, bytes, written, moved).found;
  for (const { item, own, part } of shadows) {
    const by = [...new Set(own.flatMap((s) => steps.get(s) ?? []))];
    if (by.length !== 1) continue;
    const text = strip(item.name, restOf(part)) + strip(item.name, part, by[0]! / item.ctm[0]);
    cuts.push({ start: item.start, end: item.end, text });
  }
  if (cuts.length) setContent(page, bytes, cuts);
  return pushed;
}

/** Pose d'image à réécrire : nouveau repère, ou null pour la retirer. */
interface Edit extends Pick<Spot, "name" | "start" | "end" | "path" | "inline"> {
  /** À appliquer avant le repère en place. */
  move: Matrix | null;
  image?: EmbeddedImage;
  /** Pose écrite d'avance, si l'image sort du découpage qui l'entoure ou l'emporte avec elle : elle garde son rang. */
  put?: (draw: string) => string;
}

/** Nom libre pour un objet, ajouté à une liste d'objets. */
function addObject(x: PDFDict, ref: PDFRef): string {
  for (let n = 0; ; n++) {
    const name = PDFName.of(`Alt${n}`);
    if (x.has(name)) continue;
    x.set(name, ref);
    return `Alt${n}`;
  }
}

/** Liste d'objets recopiée : elle est souvent partagée entre plusieurs pages, qui ne doivent pas changer. */
function ownResources(doc: PDFDocument, from: PDFDict | undefined): { res: PDFDict; x: PDFDict } {
  const res = from?.clone() ?? doc.context.obj({});
  const x = res.lookupMaybe(X, PDFDict)?.clone() ?? doc.context.obj({});
  res.set(X, x);
  return { res, x };
}

/**
 * Contenu (page ou bloc) avec ses images réécrites. Un bloc peut servir à plusieurs endroits : celui qui change est recopié
 * pour cette pose, l'original reste tel quel ailleurs. `gone` reçoit les objets qui ne sont plus montrés ici.
 */
function rewrite(
  doc: PDFDocument,
  bytes: Uint8Array,
  own: ReturnType<typeof ownResources>,
  edits: Edit[],
  level: number,
  gone: PDFRef[],
  extra: { start: number; end: number; text: string }[] = [],
) {
  const { res, x } = own;
  const drawing = (e: Edit) => {
    if (e.image) return `/${addObject(x, e.image.ref)} Do`;
    return e.inline ? Buffer.from(bytes.subarray(e.start, e.end)).toString("latin1") : `/${e.name} Do`;
  };
  const cuts = edits
    .filter((e) => e.path.length === level)
    .map((e) => ({
      ...e,
      text: e.move ? (e.put ? e.put(drawing(e)) : ` q ${op(e.move)} ${drawing(e)} Q `) : " ",
    }));
  const loose = cuts.some((e) => e.put);
  const deeper = new Map<number, Edit[]>();
  for (const e of edits.filter((v) => v.path.length > level)) {
    const at = e.path[level]!.start;
    pushTo(deeper, at, e);
  }
  const blocks = [...deeper.values()].map((list) => {
    const at = list[0]!.path[level]!;
    const old = x.lookup(PDFName.of(at.name), PDFStream);
    const inner = ownResources(doc, old.dict.lookupMaybe(R, PDFDict) ?? res);
    const copy = doc.context.flateStream(rewrite(doc, blockContent(old), inner, list, level + 1, gone));
    for (const [k, v] of old.dict.entries())
      if (!["/Length", "/Filter", "/DecodeParms", "/StructParent", "/StructParents"].includes(k.toString()))
        copy.dict.set(k, v);
    copy.dict.set(R, inner.res);
    return { name: at.name, start: at.start, end: at.end, text: `/${addObject(x, doc.context.register(copy))} Do` };
  });
  const body = replaceParts(bytes, [...cuts, ...blocks, ...extra]);
  // Sortir d'un découpage referme toutes les sauvegardes, celle-ci comprise. La page, elle, a déjà la sienne.
  const out = loose && level ? Buffer.concat([latin("q\n"), body]) : body;
  const used = new Set(scanPlacements(out).items.map((p) => p.name));
  // Un bloc sans liste d'objets se sert dans celle-ci : on n'y retire alors rien.
  const lent = x.keys().some((k) => {
    const o = x.lookup(k);
    return isType(o, "Form") && !o.dict.has(R);
  });
  for (const { name } of [...cuts, ...blocks]) {
    const key = PDFName.of(name);
    const ref = x.get(key);
    if (used.has(name) || !(ref instanceof PDFRef)) continue;
    gone.push(ref);
    if (!lent) x.delete(key);
  }
  return out;
}

/** Dessin fait hors de tout découpage, avec les réglages `look`, puis les réglages en place remis tels qu'ils étaient. */
const apart = (s: PageState, look: string, draw: string) =>
  ` ${"Q ".repeat(s.open + 1)}q ${look} ${draw} Q ${s.whole} `;

/** Image faite d'un seul masque, peint de la couleur en cours. */
const isMask = (o: unknown) => isType(o, "Image") && String(o.dict.lookup(PDFName.of("ImageMask"))) === "true";

/** Contenu de la page ou d'un bloc, avec la liste d'objets dont il se sert et ses réglages à chaque image qui change. */
interface Content {
  bytes: Uint8Array;
  res: PDFDict | undefined;
  states: Map<number, PageState>;
}
/** Contenu du dernier bloc de `path`, et sa liste d'objets. */
function innerContent(path: Placement[], from: PDFDict | undefined) {
  let [res, block] = [from, undefined as PDFStream | undefined];
  for (const b of path) {
    block = res?.lookup(X, PDFDict).lookup(PDFName.of(b.name), PDFStream);
    res = block?.dict.lookupMaybe(R, PDFDict) ?? res;
  }
  return { bytes: block ? blockContent(block) : new Uint8Array(), res };
}

/**
 * Instructions qui redessinent hors de sa place une image écrite dans un contenu, ou un masque avec la couleur qui le peint. Venue d'un
 * bloc, elle garde la liste d'objets de ce bloc : ses couleurs peuvent y être citées par un nom. `crop` : sa seule partie visible.
 */
function drawnApart(
  doc: PDFDocument,
  p: Spot,
  content: Content,
  own: { res: PDFDict; x: PDFDict },
  mask?: boolean,
  crop?: Rect,
) {
  const { bytes, res = own.res } = p.path.length ? content : { bytes: content.bytes };
  const paint = (level: number) => (mask && p.fill && p.fillAt === level ? p.fill : "");
  // L'image nommée par la page y est reposée sous un nouveau nom : l'ancien part avec sa première pose.
  const named = p.inline || p.path.length ? `/${p.name}` : `/${addObject(own.x, p.image as PDFRef)}`;
  const body = p.inline ? Buffer.from(bytes.subarray(p.start, p.end)).toString("latin1") : `${named} Do`;
  if (!p.path.length && !crop) return `${paint(0)} ${body}`;
  const block = doc.context.flateStream(latin(`${p.path.length ? paint(p.path.length) : ""} ${body}`), {
    Type: "XObject",
    Subtype: "Form",
    BBox: crop ? [crop.x, crop.y, crop.x + crop.w, crop.y + crop.h] : [0, 0, 1, 1],
    Resources: res.clone(),
  });
  return `${paint(0)} /${addObject(own.x, doc.context.register(block))} Do`;
}

/**
 * Déplace, remplace, retire ou ajoute des images sur une page. Renvoie les images, et les blocs qui les contenaient, que
 * la page ne montre plus.
 */
export function changeImages(page: PDFPage, changes: ImageChange[]): PDFRef[] {
  const doc = page.doc;
  const bytes = pageContentBytes(page);
  const all = imageSpots(page, bytes);
  const { box, rot, shown } = pageView(page);
  const before = page.node.Resources();
  const own = ownResources(doc, before);
  page.node.set(R, own.res);
  const edits: Edit[] = [];
  const last: string[] = [];
  const after: { start: number; end: number; text: string }[] = [];
  const kept = new Set<PDFRef>();
  // Contenus où des images changent, avec leurs réglages : chacun est lu une fois, quel que soit le nombre d'images.
  const contents = new Map<string, Content>();
  const keyOf = (path: Placement[]) => path.map((b) => b.start).join(" ");
  const moved = groupBy(
    changes.flatMap((c) => (c.k === null || c.remove || !all[c.k] ? [] : [all[c.k]!])),
    (p) => keyOf(p.path),
  );
  const contentOf = (path: Placement[]): Content => {
    const key = keyOf(path);
    let own = contents.get(key);
    if (!own) {
      const read = path.length ? innerContent(path, before) : { bytes, res: before };
      const ats = [
        ...(moved.get(key) ?? []).map((p) => p.start),
        ...(path.length ? [] : [...moved.values()].flat().flatMap((p) => p.path.slice(0, 1).map((b) => b.start))),
      ];
      own = { ...read, states: statesAt(read.bytes, ats) };
      contents.set(key, own);
    }
    return own;
  };
  const show = (ref: PDFRef) => `/${addObject(own.x, ref)} Do`;
  for (const c of changes) {
    if (c.k === null) {
      if (c.image) last.push(`q ${op(uprightIn(page, c))} ${show(c.image.ref)} Q`);
      continue;
    }
    const p = all[c.k];
    if (!p) throw new PdfEngineError("Une image a changé de place dans le document : rouvrez-le.");
    const at = { name: p.name, start: p.start, end: p.end, path: p.path, inline: p.inline };
    if (c.remove) {
      edits.push({ ...at, move: null });
      continue;
    }
    const from = seenOf(p);
    const [a, b] = [toPdfPoint(c.x, c.y, box, rot), toPdfPoint(c.x + c.w, c.y + c.h, box, rot)];
    const to = bounds([
      [a.x, a.y],
      [b.x, b.y],
    ]);
    const [sx, sy] = [to.w / from.w, to.h / from.h];
    /** Ce qui mène de la partie visible à sa nouvelle place. */
    const shift: Matrix = [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy];
    const target = c.image ? uprightIn(page, containBox(c, c.image, shown)) : mul(p.ctm, shift);
    const t = c.image ? framed(target) : to;
    const inPlace = { ...at, move: mul(target, invert(p.ctm)!), image: c.image };
    const cropped = !c.image && (!p.sight.sure || !holds(p.sight.view, framed(p.ctm)));
    if (!cropped && p.sight.sure && holds(p.sight.view, t)) {
      edits.push(inPlace);
      continue;
    }
    // L'image emporte le découpage qui la rogne, une nouvelle image en sort ; toutes deux gardent leur rang : un fond ne passe pas
    // devant le texte de la page. Seul le cadre du bloc qui la contient ne se déplace pas.
    const { around } = p;
    const free = around.sure && holds(around.view, t) && (c.image || holds(around.view, both(framed(p.ctm), p.cut)!));
    const state = free ? contentOf(p.path).states.get(p.start) : undefined;
    const back = invert(p.base);
    if (state && back) {
      const carried = `${op(mul(mul(p.base, shift), back))} ${state.flat}`;
      const put = (draw: string) => apart(state, c.image ? `${state.look} ${op(inPlace.move)}` : carried, draw);
      edits.push({ ...inPlace, put });
      continue;
    }
    const ref = c.image?.ref ?? (p.image instanceof PDFRef ? p.image : null);
    if (!ref && !p.inline) {
      edits.push(inPlace);
      continue;
    }
    // Hors du bloc qui la contient, elle est reposée juste après lui ; à la fin de la page si ses réglages ne se suivent pas.
    edits.push({ ...at, move: null });
    const mask = !c.image && (p.inline?.mask || isMask(doc.context.lookup(ref ?? undefined)));
    const crop = cropped ? framed(invert(p.ctm)!, from.x, from.y, from.x + from.w, from.y + from.h) : undefined;
    const draw = ref && !mask && !crop ? show(ref) : drawnApart(doc, p, contentOf(p.path), own, mask, crop);
    if (ref) kept.add(ref);
    const block = p.path[0];
    const out = block && invert(block.ctm);
    const there = out && contentOf([]).states.get(block.start);
    if (there)
      after.push({
        start: block.end,
        end: block.end,
        text: apart(there, `${there.look} ${op(mul(target, out))}`, draw),
      });
    else last.push(`q ${op(target)} ${draw} Q`);
  }
  const { depth } = scanPlacements(bytes);
  const gone: PDFRef[] = [];
  const main = rewrite(doc, bytes, own, edits, 0, gone, after);
  const body = Buffer.concat([latin("q\n"), main, latin(`\n${"Q ".repeat(depth + 1)}\n${last.join("\n")}\n`)]);
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(body)));
  return gone.filter((ref) => !kept.has(ref));
}

/** Page dont un bloc réutilisable se sert directement des images de la page : on ne peut rien en retirer sans risque. */
const lendsResources = (page: PDFPage, x: PDFDict) =>
  scanPlacements(pageContentBytes(page)).items.some((p) => {
    const o = x.lookup(PDFName.of(p.name));
    return (
      o instanceof PDFStream &&
      o.dict.get(PDFName.of("Subtype")) === PDFName.of("Form") &&
      !o.dict.has(PDFName.of("Resources"))
    );
  });

/** Objets du PDF encore atteints depuis son catalogue. */
function reachable(doc: PDFDocument): Set<PDFRef> {
  const seen = new Set<PDFRef>();
  const todo: unknown[] = [doc.context.trailerInfo.Root, doc.context.trailerInfo.Info];
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      todo.push(doc.context.lookup(o));
    } else if (o instanceof PDFArray) todo.push(...o.asArray());
    else if (o instanceof PDFDict) todo.push(...o.values());
    else if (o instanceof PDFStream) todo.push(o.dict);
  }
  return seen;
}

/**
 * Efface du document des images que plus aucune page ne montre. Beaucoup de PDF partagent une même liste de ressources
 * entre toutes leurs pages : y rester citée suffit à garder l'image dans le fichier. Renvoie combien y restent, parce
 * qu'une autre page ou un bloc réutilisable s'en sert.
 */
export function dropImages(doc: PDFDocument, gone: PDFRef[]): number {
  const refs = new Set(gone);
  if (!refs.size) return 0;
  const cites = (res: PDFDict | undefined) =>
    !!res
      ?.lookupMaybe(X, PDFDict)
      ?.values()
      .some((v) => refs.has(v as PDFRef));
  const pages = doc.getPages();
  // Liste héritée du dossier de pages : chaque page reçoit la sienne, puis le dossier ne la cite plus.
  const inherited = new Set<PDFDict>();
  for (const page of pages)
    for (let up = page.node.Parent(); up; up = up.Parent()) if (cites(up.lookupMaybe(R, PDFDict))) inherited.add(up);
  if (inherited.size)
    for (const page of pages) {
      const res = page.node.Resources();
      if (res && !page.node.has(R)) page.node.set(R, res);
    }
  inherited.forEach((up) => up.delete(R));
  for (const page of pages) {
    const res = page.node.Resources();
    if (!res || !cites(res)) continue;
    const x = res.lookup(X, PDFDict);
    if (lendsResources(page, x)) continue;
    const used = new Set(scanPlacements(pageContentBytes(page)).items.map((p) => PDFName.of(p.name)));
    const own = x.clone();
    for (const [name, v] of x.entries()) if (refs.has(v as PDFRef) && !used.has(name)) own.delete(name);
    const copy = res.clone();
    copy.set(X, own);
    page.node.set(R, copy);
  }
  const left = reachable(doc);
  return [...refs].filter((r) => left.has(r) && isType(doc.context.lookup(r), "Image")).length;
}

/** Note (annotation PDF standard) : lisible et modifiable dans n'importe quel lecteur. */
export function addNote(page: PDFPage, at: { x: number; y: number }, color: [number, number, number], text: string) {
  const { box, rot } = pageView(page);
  const p = toPdfPoint(at.x, at.y, box, rot);
  const ctx = page.doc.context;
  const S = 20;
  const inside = (v: number, min: number, size: number) => Math.min(Math.max(min, v), min + size - S);
  const x = inside(p.x - (rot === 180 || rot === 270 ? S : 0), box.x, box.width);
  const y = inside(p.y - (rot === 0 || rot === 270 ? S : 0), box.y, box.height);
  page.node.addAnnot(
    ctx.register(
      ctx.obj({
        Type: "Annot",
        Subtype: "Text",
        Name: "Note",
        Rect: [x, y, x + S, y + S],
        C: color,
        Contents: PDFHexString.fromText(text),
        F: 4, // imprimée avec la page
        Open: false,
      }),
    ),
  );
}
