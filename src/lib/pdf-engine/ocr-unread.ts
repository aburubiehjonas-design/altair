/**
 * AltairPDF, « Caviarder » : lignes d'écriture que l'OCR n'a pas su lire (chantier 20, tour 27). Une ligne trop floue pour la
 * machine se devine souvent à l'œil : la page et l'endroit sont donnés à la personne. Serveur seulement.
 */
import { readFile } from "node:fs/promises";
import { pluriel } from "@/lib/format/pluriel";
import { loadImageSafe, readImageHeader } from "@/lib/images/safe-image";
import { findBlobs } from "./ocr-blobs";
import type { OcrWord } from "./helpers";
import type { QcCheck } from "./qc";
import { paperLevel } from "./ocr-variants";

export type Box = { x0: number; y0: number; x1: number; y1: number };

/** Confiance en dessous de laquelle un « mot » n'est qu'un gribouillis : l'endroit est tenu pour non lu. */
export const GUESSED = 60;

/** Largeur où la page est réduite : une ligne de texte n'y est plus qu'une bande grise. */
const WIDTH = 420;
/** Hauteur d'une ligne d'écriture, en part de la largeur de la page (environ 2 à 11 mm sur une page A4). */
const [LOW, HIGH] = [0.008, 0.055];
/** Une ligne est au moins tant de fois plus longue que haute : ni un logo, ni une tache, ni une signature. */
const LONG = 6;
/** Écart de gris en dessous duquel une bande est un aplat. */
const EVEN = 12;

/**
 * Bandes d'écriture sans aucun mot lu. `gray` : gris de la page réduite, ligne par ligne ; `words` : cadres des mots lus, en
 * fractions de la page. Règle pure.
 */
export function unreadLines(gray: Uint8Array, w: number, h: number, words: Box[]): Box[] {
  const { paper, ink } = paperLevel(gray, w);
  if (paper < 100) return [];
  const mark = new Uint8Array(w * h);
  for (let i = 0; i < mark.length; i++) mark[i] = gray[i]! < ink ? 1 : 0;
  for (const b of words)
    for (let y = Math.max(0, Math.floor(b.y0 * h) - 1); y <= Math.min(h - 1, Math.ceil(b.y1 * h) + 1); y++)
      mark.fill(0, y * w + Math.max(0, Math.floor(b.x0 * w) - 1), y * w + Math.min(w, Math.ceil(b.x1 * w) + 2));
  // Mots d'une même ligne réunis : les blancs plus courts que trois lettres sont comblés.
  const gap = Math.round(w * 0.016);
  for (let y = 0; y < h; y++) {
    let last = -Infinity;
    for (let x = 0; x < w; x++) {
      if (!mark[y * w + x]) continue;
      if (x - last <= gap) mark.fill(1, y * w + last + 1, y * w + x);
      last = x;
    }
  }
  const found: Box[] = [];
  for (const blob of findBlobs({ w, h, ink: mark }, 0, Math.ceil(LONG * LOW * w))) {
    let [x0, x1, y0, y1] = [w, 0, h, 0];
    let [pale, dark] = [0, 255];
    for (let k = 0; k < blob.length; k += 2) {
      [x0, x1] = [Math.min(x0, blob[k]!), Math.max(x1, blob[k]! + 1)];
      [y0, y1] = [Math.min(y0, blob[k + 1]!), Math.max(y1, blob[k + 1]! + 1)];
      const v = gray[blob[k + 1]! * w + blob[k]!]!;
      [pale, dark] = [Math.max(pale, v), Math.min(dark, v)];
    }
    const [bw, bh] = [x1 - x0, y1 - y0];
    // Gris uni d'un bord à l'autre : la table sous une feuille gondolée. Une écriture, même très floue, varie.
    if (bw > 0.7 * w && pale - dark < EVEN) continue;
    if (bh >= LOW * w && bh <= HIGH * w && bw >= LONG * bh && blob.length / 2 > 0.4 * bw * bh)
      found.push({ x0: x0 / w, y0: y0 / h, x1: x1 / w, y1: y1 / h });
  }
  return found;
}

/** Bandes d'écriture non lues d'une image de page. */
export async function unreadIn(path: string, words: Box[]): Promise<Box[]> {
  const img = await loadImageSafe(await readFile(path)).catch(() => null);
  if (!img) return [];
  const { createCanvas } = await import("@napi-rs/canvas");
  // Réduction par moitiés : d'un seul coup, des lettres entières seraient sautées.
  let [w, h] = [img.width, img.height];
  let from: Parameters<ReturnType<ReturnType<typeof createCanvas>["getContext"]>["drawImage"]>[0] = img;
  while (w > WIDTH) {
    const to = Math.max(WIDTH, Math.ceil(w / 2));
    h = Math.max(1, Math.round((h * to) / w));
    w = to;
    const c = createCanvas(w, h);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, w, h);
    g.drawImage(from, 0, 0, w, h);
    from = c;
  }
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.drawImage(from, 0, 0);
  const { data } = g.getImageData(0, 0, w, h);
  const gray = Uint8Array.from({ length: w * h }, (_, i) => Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!));
  return unreadLines(gray, w, h, words);
}

/** Cadres dont le milieu n'est dans aucun de ceux qui sont lus ou déjà masqués. Règle pure. */
export function uncovered(boxes: Box[], read: Box[]): Box[] {
  return boxes.filter((b) => {
    const [x, y] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    return !read.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
  });
}

/** Passages qu'une lecture OCR de l'image n'a pas su lire : lignes sans aucun mot, et mots devinés au hasard. */
export async function unreadAfter(path: string, words: OcrWord[]): Promise<Box[]> {
  const img = readImageHeader(await readFile(path));
  if (!img) return [];
  const place = ({ box: b }: OcrWord) => ({
    x0: b.x / img.width,
    y0: b.y / img.height,
    x1: (b.x + b.w) / img.width,
    y1: (b.y + b.h) / img.height,
  });
  const read = words.filter((w) => w.conf >= GUESSED).map(place);
  const weak = words.filter((w) => w.conf < GUESSED && /\p{L}{3}/u.test(w.text)).map(place);
  return [...(await unreadIn(path, read)), ...uncovered(weak, read)];
}

/** Phrase courte : pages et endroits non lus ; `null` si tout a été lu. Règle pure. */
export function unreadNote(places: Map<number, Box[]>): string | null {
  const pages = [...places].filter(([, l]) => l.length).sort((a, b) => a[0] - b[0]);
  if (!pages.length) return null;
  const rest = pages.length - 8;
  return `${pages
    .slice(0, 8)
    .map(([n, l]) => `page ${n} ${whereOn(l)}`)
    .join(", ")}${rest > 0 ? ` et ${pluriel(rest, "autre page", "autres pages")}` : ""}`;
}

/** Où regarder sur la page, en mots simples. Règle pure. */
export function whereOn(lines: Box[]): string {
  const at = [...new Set(lines.map((b) => Math.min(2, Math.floor(((b.y0 + b.y1) / 2) * 3))))].sort();
  return at.length === 3 ? "partout" : at.map((k) => ["en haut", "au milieu", "en bas"][k]).join(" et ");
}

/** Contrôle ajouté quand une lecture OCR a laissé des passages de côté : le texte rendu n'est alors pas complet. */
export const unreadCheck = (places: Map<number, Box[]>): QcCheck[] => {
  const where = unreadNote(places);
  if (!where) return [];
  const detail = `Écriture floue, manuscrite ou trop déformée : ${where}. Comparez avec l'original, ou reprenez la photo bien à plat.`;
  return [{ label: "Passages non lus", status: "attention", detail }];
};
