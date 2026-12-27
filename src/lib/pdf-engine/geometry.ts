/**
 * AltairPDF : placer quelque chose sur une page telle qu'elle est AFFICHÉE (audit 360°, chantier 20). Beaucoup de vrais
 * PDF ont une rotation (/Rotate, scans paysage), une zone visible plus petite que la page (/CropBox) ou une origine
 * décalée : écrire en coordonnées brutes pose alors un numéro de travers ou hors de la page. Règles pures.
 */
import { degrees, PDFName, type PDFPage } from "pdf-lib";
import { shownSize, toPdfPoint } from "./annotate";

export type Box = { x: number; y: number; width: number; height: number };

/** Partie de `a` commune avec `b` (un lecteur n'affiche jamais hors de la MediaBox). */
export function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : b;
}

/**
 * Formats de page inhabituels, ramenés à ce que les lecteurs affichent : sans format écrit, « Letter » ; coins écrits à
 * l'envers (admis par la norme), remis à l'endroit. pdf-lib s'arrêterait net ou rendrait une largeur négative.
 */
export function ensureSize(page: PDFPage) {
  const has = (name: string) => page.node.getInheritableAttribute(PDFName.of(name));
  if (!has("MediaBox")) page.setMediaBox(0, 0, 612, 792);
  const upright = (b: Box) => ({
    x: Math.min(b.x, b.x + b.width),
    y: Math.min(b.y, b.y + b.height),
    w: Math.abs(b.width),
    h: Math.abs(b.height),
  });
  const media = page.getMediaBox();
  if (media.width < 0 || media.height < 0) {
    const { x, y, w, h } = upright(media);
    page.setMediaBox(x, y, w, h);
  }
  if (!has("CropBox")) return;
  const crop = page.getCropBox();
  if (crop.width < 0 || crop.height < 0) {
    const { x, y, w, h } = upright(crop);
    page.setCropBox(x, y, w, h);
  }
}

/** Zone visible, rotation (0, 90, 180, 270) et taille affichée d'une page. */
export function pageView(page: PDFPage) {
  ensureSize(page);
  const box = intersect(page.getCropBox(), page.getMediaBox());
  const rot = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360;
  const shown = shownSize(box, rot);
  return {
    box,
    rot,
    shown,
    /** Point affiché (en points, origine en bas à gauche de la page affichée) vers un point du PDF. */
    at: (x: number, y: number) => toPdfPoint(x / shown.w, 1 - y / shown.h, box, rot),
  };
}

/** Point tourné autour de l'origine, sens inverse des aiguilles d'une montre. */
function turnedBy(x: number, y: number, deg: number) {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Cadre de cette taille, tourné de `deg` autour de son centre, tel que `drawPage` l'attend. Règle pure. */
export function centered(cx: number, cy: number, { w, h }: { w: number; h: number }, deg: number) {
  const corner = turnedBy(-w / 2, -h / 2, deg);
  return { x: cx + corner.x, y: cy + corner.y, width: w, height: h, rotate: degrees(deg) };
}

/**
 * Où et comment poser une image de page entière pour qu'elle couvre exactement la page affichée. `turn` : quart de tour
 * (90, 180, 270) déjà appliqué à cette image dans le sens des aiguilles d'une montre (scan couché redressé pour l'OCR).
 */
export function fullPagePlacement(page: PDFPage, turn = 0) {
  const v = pageView(page);
  const { w, h } = v.shown;
  const [x, y] = turn === 90 ? [w, 0] : turn === 180 ? [w, h] : turn === 270 ? [0, h] : [0, 0];
  const o = v.at(x!, y!);
  const side = turn === 90 || turn === 270;
  return { x: o.x, y: o.y, width: side ? h : w, height: side ? w : h, rotate: degrees((v.rot + turn) % 360) };
}

/** Zones d'une page lues par `pdfinfo -box` : numéros des pages dont la zone visible diffère de la page. Règle pure. */
export function croppedPages(out: string): number[] {
  const media = new Map<number, number[]>();
  const cropped: number[] = [];
  for (const m of out.matchAll(
    /^Page\s+(\d+)\s+(MediaBox|CropBox):\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/gm,
  )) {
    const n = Number(m[1]);
    const box = [m[3], m[4], m[5], m[6]].map(Number);
    if (m[2] === "MediaBox") media.set(n, box);
    else if (media.get(n)?.some((v, i) => Math.abs(v - box[i]!) > 0.5)) cropped.push(n);
  }
  return cropped;
}

/** Orientation (1 à 8) écrite dans un bloc EXIF qui commence à `t`. 1 si absente. Règle pure. */
function exifOrientation(b: Uint8Array, t: number): number {
  if (t + 8 >= b.length) return 1;
  const le = b[t] === 0x49;
  const u16 = (p: number) => (le ? b[p]! | (b[p + 1]! << 8) : (b[p]! << 8) | b[p + 1]!);
  const u32 = (p: number) => (le ? u16(p) + u16(p + 2) * 65536 : u16(p) * 65536 + u16(p + 2));
  const ifd = t + u32(t + 4);
  if (ifd + 2 > b.length) return 1;
  const n = u16(ifd);
  for (let k = 0; k < n && ifd + 2 + (k + 1) * 12 <= b.length; k++) {
    const e = ifd + 2 + k * 12;
    if (u16(e) !== 0x0112) continue;
    const v = u16(e + 8);
    return v >= 1 && v <= 8 ? v : 1;
  }
  return 1;
}

const letters = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** Orientation EXIF d'un JPEG (1 à 8) : une photo de téléphone est souvent rangée couchée. 1 si absente. Règle pure. */
export function jpegOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 10 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xda) return 1;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2) return 1;
    if (marker === 0xe1 && letters(b, i + 4, 4) === "Exif" && i + 18 < b.length) return exifOrientation(b, i + 10);
    i += 2 + len;
  }
  return 1;
}

/**
 * Orientation EXIF d'un WebP ou d'un PNG, que le décodeur d'images laisse de côté alors que le navigateur la suit : la
 * photo se voyait droite à l'écran et sortait couchée. 1 si absente. Règle pure.
 */
export function blockOrientation(b: Uint8Array): number {
  const at = exifBlock(b);
  if (at === null) return 1;
  const prefix = letters(b, at, 4) === "Exif" ? 6 : 0;
  return exifOrientation(b.subarray(at + prefix), 0);
}

/**
 * WebP dont le bloc EXIF n'est plus reconnu : le décodeur redresse ceux qui suivent la norme et pas les autres, et la photo
 * serait tournée deux fois. Règle pure.
 */
export function webpAsStored(b: Uint8Array): Uint8Array {
  const at = exifBlock(b);
  if (at === null) return b;
  const copy = b.slice();
  copy.fill(0x58, at - 8, at - 4);
  return copy;
}

/** Début du contenu EXIF d'un WebP ou d'un PNG, ou `null`. */
function exifBlock(b: Uint8Array): number | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const webp = letters(b, 0, 4) === "RIFF" && letters(b, 8, 4) === "WEBP";
  if (!webp && letters(b, 1, 3) !== "PNG") return null;
  for (let at = webp ? 12 : 8; at + 8 <= b.length;) {
    const size = webp ? v.getUint32(at + 4, true) : v.getUint32(at);
    const name = letters(b, webp ? at : at + 4, 4);
    if (name === "EXIF" || name === "eXIf") return at + 8;
    if (name === "IEND") return null;
    at += webp ? 8 + size + (size % 2) : 12 + size;
  }
  return null;
}
