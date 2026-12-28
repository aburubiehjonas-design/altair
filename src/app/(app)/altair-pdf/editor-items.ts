/** Éditeur AltairPDF : cadre, déplacement et taille d'un ajout, en fractions de la page affichée. Règles pures. */
import type { Edit } from "@/lib/pdf-engine/annotate";
import { insidePage } from "@/lib/pdf-engine/inside-page";

export type ItemBox = { x: number; y: number; w: number; h: number };
type Page = { widthPt: number; heightPt: number };
/** Largeur d'une ligne de texte en points, pour une police de taille 1. */
export type Measure = (line: string) => number;

/** Côté du pictogramme d'une note, en points. */
export const NOTE_PT = 22;
/** Ajouts que l'on peut saisir et déplacer (une ligne réécrite et un champ restent à leur place). */
/** Réponse donnée à un champ, telle que la liste des ajouts la montre. Règle pure. */
export const answerLabel = (f: { label: string; kind: string }, v: string) =>
  f.kind === "case" ? `${f.label}${v ? "" : " (décoché)"}` : `${f.label} : ${v || "vidé"}`;

export type Movable = Exclude<Edit, { t: "remplacer" } | { t: "champ" }>;
export const isMovable = (e: Edit): e is Movable => e.t !== "remplacer" && e.t !== "champ";

export function boxOf(e: Movable, p: Page, measure: Measure): ItemBox {
  if (e.t === "note") return { x: e.x, y: e.y, w: NOTE_PT / p.widthPt, h: NOTE_PT / p.heightPt };
  if (e.t === "texte") {
    const lines = e.v.split("\n");
    const w = Math.max(1, ...lines.map(measure)) * e.s;
    return { x: e.x, y: e.y, w: w / p.widthPt, h: (lines.length * 1.2 * e.s) / p.heightPt };
  }
  if (e.t === "dessin") {
    const pts = e.pts.flat();
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(0.01, Math.max(...xs) - x), h: Math.max(0.01, Math.max(...ys) - y) };
  }
  return { x: e.x, y: e.y, w: e.w, h: e.h };
}

/** Texte écrit trop près d'un bord : ramené en entier dans la page dès la fin de la frappe. */
export function typedInside<E extends Movable>(e: E, p: Page, measure: Measure): E {
  if (e.t !== "texte") return e;
  const b = boxOf(e, p, measure);
  const [x, y] = [insidePage(b.x, b.w), insidePage(b.y, b.h)];
  return x === e.x && y === e.y ? e : { ...e, x, y };
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/** Déplacement limité à la page : un ajout ne peut pas disparaître hors du papier. */
export function moveBox(b: ItemBox, dx: number, dy: number): ItemBox {
  // Une image plus grande que la page (fond) garde le droit de dépasser, mais reste en partie visible.
  const x = b.w > 1 ? clamp(b.x + dx, 0.05 - b.w, 0.95) : clamp(b.x + dx, 0, 1 - b.w);
  const y = b.h > 1 ? clamp(b.y + dy, 0.05 - b.h, 0.95) : clamp(b.y + dy, 0, 1 - b.h);
  return { ...b, x, y };
}

/** Nouvelle taille depuis le coin en bas à droite. `ratio` : garder les proportions (image, texte, signature). */
export function sizeBox(b: ItemBox, dx: number, dy: number, ratio: boolean): ItemBox {
  const min = 0.01;
  if (!ratio) return { ...b, w: clamp(b.w + dx, min, 1 - b.x), h: clamp(b.h + dy, min, 1 - b.y) };
  const k = Math.max((b.w + dx) / b.w, (b.h + dy) / b.h, min / Math.min(b.w, b.h));
  const most = Math.min((1 - b.x) / b.w, (1 - b.y) / b.h);
  const s = most > 0 ? Math.min(k, Math.max(most, 1e-3)) : k;
  return { ...b, w: b.w * s, h: b.h * s };
}

export const keepsRatio = (e: Movable) => e.t === "image" || e.t === "image-doc" || e.t === "texte" || e.t === "dessin";

/** L'ajout `e`, qui occupait `from`, dans son nouveau cadre `to`. */
export function fitEdit(e: Movable, from: ItemBox, to: ItemBox): Movable {
  if (e.t === "note") return { ...e, x: to.x, y: to.y };
  if (e.t === "texte") {
    const s = Math.round(clamp((e.s * to.w) / from.w, 4, 96) * 10) / 10;
    return { ...e, x: to.x, y: to.y, s };
  }
  if (e.t === "dessin") {
    const fx = (v: number) => clamp(to.x + ((v - from.x) * to.w) / from.w, 0, 1);
    const fy = (v: number) => clamp(to.y + ((v - from.y) * to.h) / from.h, 0, 1);
    return { ...e, pts: e.pts.map((s) => s.map(([x, y]) => [fx(x), fy(y)] as [number, number])) };
  }
  return { ...e, ...to };
}

/** Cadre d'une image qui vient d'être choisie : 40 % de la page au plus, proportions gardées, centrée. */
export function newImageBox(img: { w: number; h: number }, p: Page): ItemBox {
  const k = Math.min((0.4 * p.widthPt) / img.w, (0.4 * p.heightPt) / img.h);
  const w = (img.w * k) / p.widthPt;
  const h = (img.h * k) / p.heightPt;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Image envoyée au serveur pour ce document. */
export interface EditorImage {
  uploadId: string;
  /** Gardé pour renvoyer l'image si le serveur l'a déjà effacée. */
  file: File;
  /** Adresse locale (blob:) pour l'afficher. */
  url: string;
  w: number;
  h: number;
}

/** Ne garde que les images encore utilisées, et renumérote les ajouts : le serveur reçoit juste le nécessaire. */
export function packImages<T>(edits: Edit[], images: T[]): { edits: Edit[]; images: T[] } {
  const used: number[] = [];
  const out = edits.map((e) => {
    if ((e.t !== "image" && e.t !== "image-doc") || e.i === undefined) return e;
    if (!used.includes(e.i)) used.push(e.i);
    return { ...e, i: used.indexOf(e.i) };
  });
  return { edits: out, images: used.map((i) => images[i]!) };
}

/**
 * Ligne de texte sous le doigt : sur un téléphone une ligne fait quelques pixels de haut, on prend la plus proche du point
 * touché, à `reach` points au plus. À égalité, la première.
 */
export function nearestLine<T extends ItemBox>(lines: T[], [x, y]: [number, number], p: Page, reach: number): T | null {
  let best: T | null = null;
  let most = reach;
  for (const l of lines) {
    const dx = Math.max(l.x - x, 0, x - l.x - l.w) * p.widthPt;
    const dy = Math.max(l.y - y, 0, y - l.y - l.h) * p.heightPt;
    const d = Math.hypot(dx, dy);
    if (d < most) [best, most] = [l, d];
    if (d === 0) return l;
  }
  return best;
}

/** Côté utilisable d'une case à cocher, en points : jusqu'à la moitié du chemin vers la case voisine, jamais au-delà. */
export function checkboxSize<T extends ItemBox & { kind: string }>(f: T, all: T[], p: Page): number {
  const gap = all
    .filter((o) => o !== f && o.kind === "case")
    .map((o) =>
      Math.max(
        Math.abs(o.x + o.w / 2 - f.x - f.w / 2) * p.widthPt,
        Math.abs(o.y + o.h / 2 - f.y - f.h / 2) * p.heightPt,
      ),
    );
  return Math.max(f.w * p.widthPt, Math.min(...gap, 200));
}
