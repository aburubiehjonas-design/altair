/**
 * AltairPDF, « Modifier » : images et champs de formulaire déjà présents sur une page (chantier 20). Serveur seulement.
 *
 * Une image de PDF est posée par une instruction (`/Nom Do`) dans un repère. On lit le contenu de la page mot à mot pour
 * retrouver chaque pose et son cadre, puis on réécrit seulement l'instruction concernée : le reste de la page n'est pas
 * touché, octet pour octet. Une image retirée quitte vraiment le fichier (réécriture qpdf ensuite).
 */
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
  PDFStream,
  PDFTextField,
  decodePDFRawStream,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import { toPdfPoint } from "./annotate";
import { PdfEngineError } from "./exec";
import { pageView, type Box } from "./geometry";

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
  /** Départ du texte en points PDF. Une suite écrite sans se replacer garde le départ de son premier morceau. */
  x: number;
  y: number;
  /** Instruction à laisser à la place si le texte est retiré (passage à la ligne de `'` et `"`). */
  leave: string;
}

/** Textes écrits par un contenu de page, avec leur point de départ. Règle pure. */
export function scanShows(b: Uint8Array): TextShow[] {
  const out: TextShow[] = [];
  const stack: { ctm: Matrix; lead: number }[] = [];
  let ctm = ID;
  let line = ID;
  let lead = 0;
  const down = (x: number, y: number) => (line = mul([1, 0, 0, 1, x, y], line));
  for (const o of operators(b)) {
    const two = o.name === "Td" || o.name === "TD" ? numbers(o, 2) : null;
    if (o.name === "q") stack.push({ ctm, lead });
    else if (o.name === "Q") {
      const top = stack.pop();
      if (top) ({ ctm, lead } = top);
    } else if (o.name === "cm") {
      const m = numbers(o, 6);
      if (m) ctm = mul(m as Matrix, ctm);
    } else if (o.name === "BT") line = ID;
    else if (o.name === "Tm") line = (numbers(o, 6) as Matrix | null) ?? line;
    else if (o.name === "TL") lead = numbers(o, 1)?.[0] ?? lead;
    else if (two) {
      if (o.name === "TD") lead = -two[1]!;
      down(two[0]!, two[1]!);
    } else if (o.name === "T*") down(0, -lead);
    else if (["Tj", "TJ", "'", '"'].includes(o.name)) {
      const next = o.name === "'" || o.name === '"';
      if (next) down(0, -lead);
      const m = mul(line, ctm);
      out.push({ start: o.start, end: o.end, x: m[4], y: m[5], leave: next ? "T*" : "" });
    }
  }
  return out;
}

/** Contenu décompressé d'une page (plusieurs morceaux possibles). */
function contentOf(page: PDFPage): Uint8Array {
  const c = page.node.Contents();
  const streams = c instanceof PDFArray ? c.asArray().map((r) => page.doc.context.lookup(r)) : c ? [c] : [];
  const parts = streams.flatMap((s) =>
    s instanceof PDFRawStream ? [decodePDFRawStream(s).decode()] : s instanceof PDFStream ? [s.getContents()] : [],
  );
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length + 1, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
    out[at++] = 10;
  }
  return out;
}

const xObjects = (page: PDFPage) => page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);

function imagePlacements(page: PDFPage, bytes: Uint8Array): Placement[] {
  const x = xObjects(page);
  if (!x) return [];
  return scanPlacements(bytes).items.filter((p) => {
    const o = x.lookup(PDFName.of(p.name));
    return o instanceof PDFStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image") && !!invert(p.ctm);
  });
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
  return imagePlacements(page, contentOf(page)).flatMap(({ ctm }, k) => {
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

/** Remplit les champs ; un champ inconnu ou un choix absent est refusé clairement. */
export function fillFields(doc: PDFDocument, values: { n: string; v: string }[]): void {
  const form = doc.getForm();
  for (const { n, v } of values) {
    const f = form.getFields().find((x) => x.getName() === n);
    if (!f) throw new PdfEngineError(`Le champ « ${n} » n'existe plus dans ce document.`);
    try {
      if (f instanceof PDFTextField) f.setText(v || undefined);
      else if (f instanceof PDFCheckBox) {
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
    form.updateFieldAppearances();
  } catch {
    throw new PdfEngineError("Un champ contient un caractère que la police du formulaire ne sait pas écrire.");
  }
}

type FracBox = { x: number; y: number; w: number; h: number };
export type ImageChange = FracBox & {
  /** Image existante visée, ou null pour un ajout. */
  k: number | null;
  /** Nouvelle image, déjà incorporée au document. */
  image?: PDFImage;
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

/**
 * Retire du contenu de la page les textes qui partent d'un des cadres (fractions de la page affichée). Renvoie le nombre
 * de textes retirés. À vérifier ensuite sur le texte lu : une ligne écrite d'un bloc avec sa voisine partirait avec elle.
 */
export function cutText(page: PDFPage, lines: FracBox[]): number {
  const { box, rot, shown } = pageView(page);
  const bytes = contentOf(page);
  const [mx, my] = [2 / shown.w, 1 / shown.h];
  const cuts = scanShows(bytes).filter((t) => {
    const [x, y] = toShownPoint(t.x, t.y, box, rot);
    return lines.some((l) => x > l.x - mx && x < l.x + l.w + mx && y > l.y - my && y < l.y + l.h + my);
  });
  if (cuts.length) {
    const body = replaceParts(
      bytes,
      cuts.map((c) => ({ ...c, text: ` ${c.leave} ` })),
    );
    page.node.set(PDFName.of("Contents"), page.doc.context.register(page.doc.context.flateStream(body)));
  }
  return cuts.length;
}

/** Déplace, remplace, retire ou ajoute des images sur une page. */
export function changeImages(page: PDFPage, changes: ImageChange[]): void {
  const doc = page.doc;
  const bytes = contentOf(page);
  const all = imagePlacements(page, bytes);
  const { box, rot, shown } = pageView(page);
  // Ressources recopiées : elles sont souvent partagées entre plusieurs pages, qui ne doivent pas changer.
  const res = page.node.Resources()?.clone() ?? doc.context.obj({});
  const x = res.lookupMaybe(PDFName.of("XObject"), PDFDict)?.clone() ?? doc.context.obj({});
  res.set(PDFName.of("XObject"), x);
  page.node.set(PDFName.of("Resources"), res);
  let fresh = 0;
  const add = (image: PDFImage) => {
    let name = "";
    do name = `Alt${fresh++}`;
    while (x.has(PDFName.of(name)));
    x.set(PDFName.of(name), image.ref);
    return name;
  };
  const cuts: { name: string; start: number; end: number; text: string }[] = [];
  const last: string[] = [];
  for (const c of changes) {
    if (c.k === null) {
      if (c.image) last.push(`q ${op(uprightIn(page, c))} /${add(c.image)} Do Q`);
      continue;
    }
    const p = all[c.k];
    if (!p) throw new PdfEngineError("Une image a changé de place dans le document : rouvrez-le.");
    if (c.remove) {
      cuts.push({ ...p, text: "" });
      continue;
    }
    let target: Matrix;
    if (c.image) target = uprightIn(page, containBox(c, c.image, shown));
    else {
      const corner = (u: number, v: number) => {
        const m = mul([1, 0, 0, 1, u, v], p.ctm);
        return [m[4], m[5]] as [number, number];
      };
      const from = bounds([corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)]);
      const [a, b] = [toPdfPoint(c.x, c.y, box, rot), toPdfPoint(c.x + c.w, c.y + c.h, box, rot)];
      const to = bounds([
        [a.x, a.y],
        [b.x, b.y],
      ]);
      const [sx, sy] = [to.w / from.w, to.h / from.h];
      target = mul(p.ctm, [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy]);
    }
    const name = c.image ? add(c.image) : p.name;
    if (p.clipped) {
      // Sous un découpage, l'image déplacée serait rognée : elle est reposée à la fin, par-dessus la page.
      cuts.push({ ...p, text: "" });
      last.push(`q ${op(target)} /${name} Do Q`);
    } else cuts.push({ ...p, text: `q ${op(mul(target, invert(p.ctm)!))} /${name} Do Q` });
  }
  const { depth } = scanPlacements(bytes);
  const body = Buffer.concat([
    latin("q\n"),
    replaceParts(bytes, cuts),
    latin(`\n${"Q ".repeat(depth + 1)}\n${last.join("\n")}\n`),
  ]);
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(body)));
  // Une image qui n'est plus posée nulle part sur la page quitte ses ressources, donc le fichier.
  const used = new Set(scanPlacements(body).items.map((p) => PDFName.of(p.name)));
  for (const c of cuts) {
    const name = PDFName.of(c.name);
    if (!used.has(name)) x.delete(name);
  }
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
