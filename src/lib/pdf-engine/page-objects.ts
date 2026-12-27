/**
 * AltairPDF, « Modifier » : images et champs de formulaire déjà présents sur une page (chantier 20). Serveur seulement.
 *
 * Une image de PDF est posée par une instruction (`/Nom Do`) dans un repère. On lit le contenu de la page mot à mot pour
 * retrouver chaque pose et son cadre, puis on réécrit seulement l'instruction concernée : le reste de la page n'est pas
 * touché, octet pour octet. Une image retirée quitte vraiment le fichier (réécriture qpdf ensuite).
 */
import { pushTo } from "@/lib/cache/memo";
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFHexString,
  PDFRadioGroup,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  PDFTextField,
  TextAlignment,
  layoutMultilineText,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import type { EmbeddedImage } from "./helpers";
import { toPdfPoint } from "./annotate";
import { PdfEngineError } from "./exec";
import { pageView, type Box } from "./geometry";
import { CONTENT_MAX_BYTES, contentBytes } from "./stream-bytes";
import { baseOf, fontName, fontReads, glyphWidths, type Word } from "./text-edit";

/** Repère PDF [a b c d e f] : un point (x, y) devient (ax + cy + e, bx + dy + f). */
export type Matrix = [number, number, number, number, number, number];
const ID: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` appliqué d'abord, puis `n`. Règle pure. */
export const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** Repère inverse ; null si le repère est écrasé (image de surface nulle). Règle pure. */
export function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return null;
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(m[4] * a + m[5] * c), -(m[4] * b + m[5] * d)];
}

export interface Placement {
  name: string;
  /** Position de l'instruction `/Nom Do` dans le contenu. */
  start: number;
  end: number;
  ctm: Matrix;
  /** Un découpage est actif : l'image déplacée en place pourrait y disparaître. */
  clipped: boolean;
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([..."()<>[]{}/%"].map((c) => c.charCodeAt(0)));

interface Operator {
  name: string;
  args: { s: string; at: number }[];
  /** Du premier opérande (compris) à la fin de l'instruction. */
  start: number;
  end: number;
}

/** Instructions d'un contenu de page, une à une ; textes, commentaires et images écrites sur place sont sautés. */
function* operators(b: Uint8Array): Generator<Operator> {
  let args: { s: string; at: number }[] = [];
  let start = -1;
  let i = 0;
  const n = b.length;
  while (i < n) {
    const c = b[i]!;
    if (WS.has(c)) {
      i++;
      continue;
    }
    if (c === 0x25) {
      while (i < n && b[i] !== 10 && b[i] !== 13) i++;
      continue;
    }
    if (start < 0) start = i;
    if (c === 0x28) {
      const at = i;
      let level = 0;
      for (; i < n; i++) {
        if (b[i] === 0x5c) i++;
        else if (b[i] === 0x28) level++;
        else if (b[i] === 0x29 && --level === 0) break;
      }
      i++;
      args.push({ s: "()", at });
      continue;
    }
    if (c === 0x3c && b[i + 1] !== 0x3c) {
      const at = i;
      while (i < n && b[i] !== 0x3e) i++;
      i++;
      args.push({ s: "<>", at });
      continue;
    }
    if (DELIM.has(c) && c !== 0x2f) {
      i++;
      continue;
    }
    const at = i;
    i++;
    while (i < n && !WS.has(b[i]!) && !DELIM.has(b[i]!)) i++;
    const s = String.fromCharCode(...b.subarray(at, Math.min(i, at + 256)));
    if (c === 0x2f || /^[+-]?[\d.]/.test(s)) {
      args.push({ s, at });
      continue;
    }
    yield { name: s, args, start, end: i };
    if (s === "ID") {
      // Image écrite dans le contenu même : ses octets ne sont pas des instructions, on saute jusqu'à « EI ».
      i++;
      while (i < n && !(WS.has(b[i - 1]!) && b[i] === 0x45 && b[i + 1] === 0x49 && (i + 2 >= n || WS.has(b[i + 2]!))))
        i++;
      i += 2;
    }
    args = [];
    start = -1;
  }
}

/** Les `count` derniers opérandes en nombres, ou null. */
function numbers(o: Operator, count: number): number[] | null {
  const v = o.args.slice(-count).map((a) => Number(a.s));
  return v.length === count && v.every(Number.isFinite) ? v : null;
}

/** Poses d'objets d'un contenu de page, avec leur repère. `depth` = sauvegardes restées ouvertes. Règle pure. */
export function scanPlacements(b: Uint8Array): { items: Placement[]; depth: number } {
  const items: Placement[] = [];
  const stack: { ctm: Matrix; clipped: boolean }[] = [];
  let ctm = ID;
  let clipped = false;
  for (const o of operators(b)) {
    if (o.name === "q") stack.push({ ctm, clipped });
    else if (o.name === "Q") {
      const top = stack.pop();
      if (top) ({ ctm, clipped } = top);
    } else if (o.name === "cm") {
      const m = numbers(o, 6);
      if (m) ctm = mul(m as Matrix, ctm);
    } else if (o.name === "W" || o.name === "W*") clipped = true;
    else if (o.name === "Do") {
      const name = o.args.at(-1);
      if (name?.s.startsWith("/")) items.push({ name: name.s.slice(1), start: name.at, end: o.end, ctm, clipped });
    }
  }
  return { items, depth: stack.length };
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

/**
 * Textes écrits par un contenu de page, avec leur point de départ. `fonts` : chasses de chaque police de la page, pour
 * suivre aussi chaque lettre, jusqu'à `MAX_GLYPHS` : un petit fichier peut en cacher des millions (C13-114). Règle pure.
 */
export function scanShows(b: Uint8Array, fonts: (name: string) => Widths | null = () => null): TextShow[] {
  const out: TextShow[] = [];
  let left = MAX_GLYPHS;
  const start = { ctm: ID, lead: 0, key: "", font: null as Widths | null, size: 0, letter: 0, word: 0, stretch: 1 };
  const stack: (typeof start)[] = [];
  let g = { ...start };
  let line = ID;
  let at = ID;
  const down = (x: number, y: number) => (at = line = mul([1, 0, 0, 1, x, y], line));
  for (const o of operators(b)) {
    const one = () => numbers(o, 1)?.[0];
    if (o.name === "q") stack.push({ ...g });
    else if (o.name === "Q") g = stack.pop() ?? g;
    else if (o.name === "cm") {
      const m = numbers(o, 6);
      if (m) g.ctm = mul(m as Matrix, g.ctm);
    } else if (o.name === "BT") at = line = ID;
    else if (o.name === "Tm") at = line = (numbers(o, 6) as Matrix | null) ?? line;
    else if (o.name === "TL") g.lead = one() ?? g.lead;
    else if (o.name === "Tc") g.letter = one() ?? g.letter;
    else if (o.name === "Tw") g.word = one() ?? g.word;
    else if (o.name === "Tz") g.stretch = (one() ?? 100) / 100;
    else if (o.name === "Tf") {
      g.key = o.args.at(-2)?.s.slice(1) ?? "";
      g.font = fonts(g.key);
      g.size = one() ?? 0;
    } else if (o.name === "Td" || o.name === "TD") {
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
        parts = [];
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
const isType = (o: unknown, t: string): o is PDFStream =>
  o instanceof PDFStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of(t);

/** Contenu d'un bloc réutilisable du PDF (Form XObject) ; vide s'il est illisible. */
function blockContent(o: PDFStream): Uint8Array {
  try {
    return o instanceof PDFRawStream ? contentBytes(o) : o.getContents();
  } catch (e) {
    // Trop lourd : le dire. Le rendre vide effacerait le bloc du fichier produit.
    if (e instanceof PdfEngineError) throw e;
    return new Uint8Array();
  }
}

type Rect = { x: number; y: number; w: number; h: number };

/** Image posée sur la page, directement ou dans un bloc. `ctm` : repère de la page, blocs compris. */
interface Spot extends Placement {
  /** Blocs traversés, du plus grand au plus petit ; vide si l'image est posée directement sur la page. */
  path: Placement[];
  /** Cadre des blocs dans la page : ce qui en sort ne s'affiche pas. */
  room: Rect | null;
}

const MAX_BLOCK_DEPTH = 5;
const MAX_BLOCKS = 500;

/** Cadre d'un rectangle une fois passé dans un repère. */
const framed = (m: Matrix, x0 = 0, y0 = 0, x1 = 1, y1 = 1): Rect => {
  const at = (x: number, y: number) => mul([1, 0, 0, 1, x, y], m).slice(4) as [number, number];
  return bounds([at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1)]);
};
const overlap = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};

/** Images de la page : d'abord celles posées directement, puis celles rangées dans des blocs, toujours dans le même ordre. */
function imageSpots(page: PDFPage, bytes: Uint8Array): Spot[] {
  const own: Spot[] = [];
  const inner: Spot[] = [];
  const scans = new Map<PDFStream, Placement[]>();
  let blocks = 0;
  const visit = (items: Placement[], res: PDFDict | undefined, base: Matrix, up: Omit<Spot, keyof Placement>) => {
    const x = res?.lookupMaybe(X, PDFDict);
    if (!x) return;
    for (const p of items) {
      const o = x.lookup(PDFName.of(p.name));
      const ctm = mul(p.ctm, base);
      if (isType(o, "Image")) {
        const seen = up.room && overlap(framed(ctm), up.room);
        if (!invert(ctm) || (seen && (seen.w <= 0 || seen.h <= 0))) continue;
        const clipped = p.clipped || up.path.some((b) => b.clipped);
        (up.path.length ? inner : own).push({ ...p, ctm, clipped, ...up });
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
        if (!scans.has(o)) scans.set(o, scanPlacements(blockContent(o)).items);
        visit(scans.get(o)!, o.dict.lookupMaybe(R, PDFDict) ?? res, inside, {
          path: [...up.path, p],
          room: box && up.room ? overlap(box, up.room) : (box ?? up.room),
        });
      }
    }
  };
  visit(scanPlacements(bytes).items, page.node.Resources(), ID, { path: [], room: null });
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
export interface PageField {
  name: string;
  kind: "texte" | "case" | "liste";
  value: string;
  choices?: string[];
  multiline?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

const bounds = (pts: [number, number][]) => {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** Images de la page que l'on peut déplacer, remplacer ou retirer, avec leur cadre affiché. */
export function listImages(page: PDFPage): PageImage[] {
  const { box, rot } = pageView(page);
  return imageSpots(page, pageContentBytes(page)).flatMap(({ ctm }, k) => {
    const corner = (u: number, v: number) => {
      const [x, y] = mul([1, 0, 0, 1, u, v], ctm).slice(4) as [number, number];
      return toShownPoint(x, y, box, rot);
    };
    const b = bounds([corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)]);
    // Traits et points faits d'une image, ou image hors de la page : rien à saisir à l'écran.
    if (b.w < 0.01 || b.h < 0.01 || b.x > 0.99 || b.y > 0.99 || b.x + b.w < 0.01 || b.y + b.h < 0.01) return [];
    return [{ k, ...b }];
  });
}

/** Champs de formulaire de la page que l'on peut remplir. */
export function listFields(doc: PDFDocument, page: PDFPage): PageField[] {
  if (!doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)) return [];
  const { box, rot } = pageView(page);
  const here = new Set(
    page.node
      .Annots()
      ?.asArray()
      .map((r) => doc.context.lookup(r)) ?? [],
  );
  return doc
    .getForm()
    .getFields()
    .flatMap((f): PageField[] => {
      if (f.isReadOnly()) return [];
      const base =
        f instanceof PDFTextField
          ? { kind: "texte" as const, value: f.getText() ?? "", multiline: f.isMultiline() }
          : f instanceof PDFCheckBox
            ? { kind: "case" as const, value: f.isChecked() ? "1" : "" }
            : f instanceof PDFDropdown
              ? { kind: "liste" as const, value: f.getSelected()[0] ?? "", choices: f.getOptions() }
              : f instanceof PDFRadioGroup
                ? { kind: "liste" as const, value: f.getSelected() ?? "", choices: f.getOptions() }
                : null;
      if (!base) return [];
      const w = f.acroField.getWidgets().find((x) => here.has(x.dict));
      if (!w) return [];
      const r = w.getRectangle();
      const b = bounds([toShownPoint(r.x, r.y, box, rot), toShownPoint(r.x + r.width, r.y + r.height, box, rot)]);
      return [{ name: f.getName(), ...base, ...b }];
    });
}

/** Place offerte au texte dans chaque cadre du champ, marges comprises (mêmes règles que pdf-lib, qui écrit l'aspect). */
function textRooms(f: PDFTextField): { width: number; height: number }[] {
  return f.acroField.getWidgets().map((w) => {
    const r = w.getRectangle();
    const edge = 2 * ((w.getBorderStyle()?.getWidth() ?? 0) + 1);
    const turned = Math.abs(w.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 === 90;
    const [width, height] = turned ? [r.height, r.width] : [r.width, r.height];
    return { width: width - edge, height: height - edge };
  });
}

/** Le texte tient-il dans le cadre à cette taille ? */
function fits(text: string, font: PDFFont, size: number, multiline: boolean, room: { width: number; height: number }) {
  if (!multiline) return font.widthOfTextAtSize(text, size) <= room.width + 0.5;
  const { lines } = layoutMultilineText(text, {
    alignment: TextAlignment.Left,
    fontSize: size,
    font,
    bounds: { x: 0, y: 0, ...room },
  });
  return lines.every((l) => l.width <= room.width + 0.5 && l.y >= -0.5);
}

/** Taille écrite dans le réglage d'aspect du champ (`/Helv 12 Tf`) ; 0 ou absente = automatique. */
const sizeOf = (da: string | undefined) => Number(da?.match(/([\d.]{1,20})\s{1,20}Tf/)?.[1] ?? 0);

/**
 * Remplit les champs ; un champ inconnu, verrouillé ou un choix absent est refusé clairement. Renvoie les champs dont le
 * texte dépasse du cadre (`own` : police à prendre si celle des formulaires ne sait pas écrire) : il est bien dans le fichier, mais une partie ne se voit pas.
 */
export function fillFields(doc: PDFDocument, values: { n: string; v: string }[], own?: PDFFont): string[] {
  const form = doc.getForm();
  const tight: string[] = [];
  const restore: (() => void)[] = [];
  // pdf-lib agrandit un texte de plusieurs lignes jusqu'à le couper, et fige la taille trouvée dans le champ. On choisit
  // donc la taille comme les lecteurs de PDF (celle du champ, ou 12 points, réduite tant que le texte dépasse), le temps
  // d'écrire l'aspect ; le réglage d'origine est remis ensuite.
  const place = (f: PDFTextField, text: string) => {
    const DA = PDFName.of("DA");
    const holders = [f.acroField, ...f.acroField.getWidgets()];
    for (const { dict } of holders) {
      const before = dict.get(DA);
      restore.push(() => (before ? dict.set(DA, before) : dict.delete(DA)));
    }
    const rooms = textRooms(f);
    const font = own ?? form.getDefaultFont();
    const multiline = f.isMultiline();
    const all = (size: number) => rooms.every((r) => fits(text, font, size, multiline, r));
    const set = Math.max(...holders.map((h) => sizeOf(h.getDefaultAppearance())));
    if (set && all(set)) return;
    // Une seule ligne en taille automatique : pdf-lib la calcule juste.
    let size = !set && !multiline ? 4 : Math.min(set || 12, multiline ? 12 : 500);
    while (size > 4 && !all(size)) size = Math.max(4, size - 0.5);
    if (!all(size)) tight.push(f.getName());
    if (!set && !multiline) return;
    for (const h of holders) {
      const da = h.getDefaultAppearance();
      if (da) h.dict.set(DA, PDFString.of(da.replace(/[\d.]{1,20}(\s{1,20}Tf)/, `${size}$1`)));
      else if (h === f.acroField) h.dict.set(DA, PDFString.of(`/Helv ${size} Tf 0 g`));
    }
  };
  for (const { n, v } of values) {
    const f = form.getFields().find((x) => x.getName() === n);
    if (!f) throw new PdfEngineError(`Le champ « ${n} » n'existe plus dans ce document.`);
    if (f.isReadOnly()) throw new PdfEngineError(`Le champ « ${n} » est verrouillé par l'auteur du document.`);
    try {
      if (f instanceof PDFTextField) {
        f.setText(v || undefined);
        if (v) place(f, v);
      } else if (f instanceof PDFCheckBox) {
        if (v) f.check();
        else f.uncheck();
      } else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup) {
        if (v && !f.getOptions().includes(v)) throw new Error("choix absent");
        if (v) f.select(v);
        else f.clear();
      }
    } catch {
      throw new PdfEngineError(`« ${v.slice(0, 40)} » ne peut pas être écrit dans le champ « ${n} ».`);
    }
  }
  try {
    form.updateFieldAppearances(own);
  } catch {
    throw new PdfEngineError("Un champ contient un caractère que la police du formulaire ne sait pas écrire.");
  }
  restore.forEach((r) => r());
  return tight;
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

const op = (m: Matrix) => `${m.map((v) => (Math.abs(v) < 1e-6 ? "0" : v.toFixed(5))).join(" ")} cm`;

const latin = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 255);

/** Remplace des morceaux d'un contenu ; tout le reste est gardé octet pour octet. */
function replaceParts(bytes: Uint8Array, cuts: { start: number; end: number; text: string }[]): Buffer {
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
function setContent(page: PDFPage, bytes: Uint8Array, cuts: { start: number; end: number; text: string }[]) {
  const body = replaceParts(bytes, cuts);
  page.node.set(PDFName.of("Contents"), page.doc.context.register(page.doc.context.flateStream(body)));
}

/**
 * Retire du contenu de la page les lettres écrites dans un des cadres (fractions de la page affichée) ; un texte dont la
 * police ne dit pas ses chasses part en entier, s'il commence dans le cadre. Renvoie le nombre de textes touchés. À vérifier
 * ensuite sur le texte lu.
 */
export function cutText(page: PDFPage, lines: FracBox[]): number {
  const { box, rot, shown } = pageView(page);
  const bytes = pageContentBytes(page);
  const [mx, my] = [2 / shown.w, 1 / shown.h];
  const inside = (p: { x: number; y: number }, side: number) => {
    const [x, y] = toShownPoint(p.x, p.y, box, rot);
    return lines.some((l) => x > l.x - side && x < l.x + l.w + side && y > l.y - my && y < l.y + l.h + my);
  };
  const cuts = scanShows(bytes, pageWidths(page)).flatMap(({ parts, start, end, leave, ...from }) => {
    if (!parts) return inside(from, mx) ? [{ start, end, text: ` ${leave} ` }] : [];
    const gone = new Set<unknown>(parts.filter((p) => "hex" in p && inside(p, 0)));
    return gone.size ? [{ start, end, text: ` ${leave} ${showWithout(parts, gone)} ` }] : [];
  });
  if (cuts.length) setContent(page, bytes, cuts);
  return cuts.length;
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
  const cuts = scanShows(bytes, pageWidths(page)).flatMap(({ parts, start, end, leave, em, ...from }) => {
    if (!em) return [];
    if (!parts) {
      // Chasses inconnues (Helvetica du lecteur) : le texte entier avance, puis l'avance est rendue.
      const b = leave.includes("Tw") ? undefined : boxAt(from, 0.4);
      if (!b) return [];
      const kern = (by: number) => `[${((by * 1000) / em).toFixed(3)}] TJ`;
      const show = Buffer.from(bytes.subarray(start, end)).toString("latin1").replace(/'$/, "Tj");
      return [{ start, end, text: ` ${leave} ${kern(-b.dx)} ${show} ${kern(b.dx)} ` }];
    }
    let any = false;
    const text = showMoved(parts, (p) => {
      if (!("hex" in p)) return 0;
      const b = boxAt(p);
      if (!b) return 0;
      any = true;
      return (b.dx * 1000) / em;
    });
    return any ? [{ start, end, text: ` ${leave} ${text} ` }] : [];
  });
  if (cuts.length) setContent(page, bytes, cuts);
  return pushed;
}

/** Pose d'image à réécrire : nouveau repère, ou null pour la retirer. */
interface Edit extends Pick<Spot, "name" | "start" | "end" | "path"> {
  /** À appliquer avant le repère en place. */
  move: Matrix | null;
  image?: EmbeddedImage;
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
) {
  const { res, x } = own;
  const cuts = edits
    .filter((e) => e.path.length === level)
    .map((e) => ({
      ...e,
      text: e.move ? `q ${op(e.move)} /${e.image ? addObject(x, e.image.ref) : e.name} Do Q` : "",
    }));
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
  const out = replaceParts(bytes, [...cuts, ...blocks]);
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
  const last: { m: Matrix; ref: PDFRef }[] = [];
  /** Objet nommé `p.name` là où l'image est posée (liste de la page ou du dernier bloc). */
  const refOf = (p: Spot): PDFRef | null => {
    let res = before;
    for (const b of p.path) {
      const o = res?.lookupMaybe(X, PDFDict)?.lookup(PDFName.of(b.name));
      if (isType(o, "Form")) res = o.dict.lookupMaybe(R, PDFDict) ?? res;
    }
    const ref = res?.lookupMaybe(X, PDFDict)?.get(PDFName.of(p.name));
    return ref instanceof PDFRef ? ref : null;
  };
  for (const c of changes) {
    if (c.k === null) {
      if (c.image) last.push({ m: uprightIn(page, c), ref: c.image.ref });
      continue;
    }
    const p = all[c.k];
    if (!p) throw new PdfEngineError("Une image a changé de place dans le document : rouvrez-le.");
    const at = { name: p.name, start: p.start, end: p.end, path: p.path };
    if (c.remove) {
      edits.push({ ...at, move: null });
      continue;
    }
    let target: Matrix;
    if (c.image) target = uprightIn(page, containBox(c, c.image, shown));
    else {
      const from = framed(p.ctm);
      const [a, b] = [toPdfPoint(c.x, c.y, box, rot), toPdfPoint(c.x + c.w, c.y + c.h, box, rot)];
      const to = bounds([
        [a.x, a.y],
        [b.x, b.y],
      ]);
      const [sx, sy] = [to.w / from.w, to.h / from.h];
      target = mul(p.ctm, [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy]);
    }
    const t = framed(target);
    const seen = p.room ? overlap(t, p.room) : t;
    const cropped = p.clipped || seen.w < t.w - 1 || seen.h < t.h - 1;
    const ref = c.image?.ref ?? refOf(p);
    if (cropped && ref) {
      // Sous un découpage ou hors de son bloc, l'image serait rognée : elle est reposée à la fin, par-dessus la page.
      edits.push({ ...at, move: null });
      last.push({ m: target, ref });
    } else edits.push({ ...at, move: mul(target, invert(p.ctm)!), image: c.image });
  }
  const { depth } = scanPlacements(bytes);
  const gone: PDFRef[] = [];
  const main = rewrite(doc, bytes, own, edits, 0, gone);
  const body = Buffer.concat([
    latin("q\n"),
    main,
    latin(
      `\n${"Q ".repeat(depth + 1)}\n${last.map((l) => `q ${op(l.m)} /${addObject(own.x, l.ref)} Do Q`).join("\n")}\n`,
    ),
  ]);
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(body)));
  const kept = new Set(last.map((l) => l.ref));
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
