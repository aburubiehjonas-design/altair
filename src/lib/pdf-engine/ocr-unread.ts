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
/** Même mesure pour un mot isolé, « 12,50 » par exemple. */
const SHORT = 1.6;
/** Écart de gris en dessous duquel une bande est un aplat. */
const EVEN = 12;

/**
 * Bandes d'écriture sans aucun mot lu. `gray` : gris de la page réduite, ligne par ligne ; `words` : cadres des mots lus, en
 * fractions de la page. Règle pure.
 */
export function unreadLines(gray: Uint8Array, w: number, h: number, words: Box[], long = LONG): Box[] {
  const { paper, ink } = paperLevel(gray, w);
  if (paper < 100) return [];
  const mark = new Uint8Array(w * h);
  for (let i = 0; i < mark.length; i++) mark[i] = gray[i]! < ink ? 1 : 0;
  for (const b of words)
    for (let y = Math.max(0, Math.floor(b.y0 * h) - 1); y <= Math.min(h - 1, Math.ceil(b.y1 * h) + 1); y++)
      mark.fill(0, y * w + Math.max(0, Math.floor(b.x0 * w) - 1), y * w + Math.min(w, Math.ceil(b.x1 * w) + 2));
  // Mots d'une même ligne réunis : les blancs plus courts que trois lettres sont comblés.
  // Une page en paysage a des lettres de la même taille : c'est son petit côté qui donne l'échelle.
  const side = Math.min(w, h);
  const gap = Math.round(side * 0.016);
  for (let y = 0; y < h; y++) {
    let last = -Infinity;
    for (let x = 0; x < w; x++) {
      if (!mark[y * w + x]) continue;
      if (x - last <= gap) mark.fill(1, y * w + last + 1, y * w + x);
      last = x;
    }
  }
  const found: Box[] = [];
  for (const blob of findBlobs({ w, h, ink: mark }, 0, Math.ceil(long * LOW * side))) {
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
    if (bw > 0.7 * w && (pale - dark < EVEN || !y0 || y1 === h)) continue;
    if (bh >= LOW * side && bh <= HIGH * side && bw >= long * bh && blob.length / 2 > 0.4 * bw * bh)
      found.push({ x0: x0 / w, y0: y0 / h, x1: x1 / w, y1: y1 / h });
  }
  return found;
}

/**
 * Page réduite, sans son ombre ni les filets de ses tableaux : un mot seul dans sa case s'y détache. Chaque endroit est
 * ramené au blanc de son papier. Règle pure.
 */
export function bareWords(gray: Uint8Array, w: number, h: number): Uint8Array {
  const size = 24;
  const [cols, rows] = [Math.ceil(w / size), Math.ceil(h / size)];
  const levels = new Uint32Array(256);
  const paper = Array.from({ length: cols * rows }, (_, i) => {
    const [cx, cy] = [(i % cols) * size, Math.floor(i / cols) * size];
    // Points comptés par gris plutôt que triés : le tri arrêtait le serveur plus d'une demi-seconde par page (C10-156).
    levels.fill(0);
    let seen = 0;
    for (let y = Math.max(0, cy - size / 2); y < Math.min(h, cy + 1.5 * size); y++)
      for (let x = Math.max(0, cx - size / 2); x < Math.min(w, cx + 1.5 * size); x++, seen++)
        levels[gray[y * w + x]!]!++;
    let v = 0;
    for (let below = levels[0]!; below <= Math.floor(seen * 0.8); below += levels[v]!) v++;
    return v;
  });
  // Fond bien plus foncé que la page (bandeau, table, carte noire) : ses lettres claires passeraient pour du papier.
  const page = Math.max(70, 0.4 * [...paper].sort((a, b) => a - b)[Math.floor(paper.length * 0.8)]!);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = Math.max(1, paper[Math.floor(y / size) * cols + Math.floor(x / size)]!);
      out[y * w + x] = p < page || gray[y * w + x]! >= 0.85 * p ? 255 : 0;
    }
  // Filets : bien plus longs qu'un mot, ou bien plus hauts qu'une ligne.
  const rules: number[] = [];
  const runs = (step: number, size2: number, other: number, jump: number, least: number) => {
    for (let j = 0; j < other; j++)
      for (let i = 0, from = 0; i <= size2; i++) {
        if (i < size2 && !out[j * jump + i * step]) continue;
        if (i - from >= least) for (let k = from; k < i; k++) rules.push(j * jump + k * step);
        from = i + 1;
      }
  };
  runs(1, w, h, w, 0.12 * w);
  runs(w, h, w, 1, HIGH * w);
  for (const k of rules) out[k] = 255;
  return out;
}

type Img = NonNullable<Awaited<ReturnType<typeof loadImageSafe>>>;

/** Image réduite à `width` points de large au plus, en gris : chaque point garde sa composante la plus foncée. */
export async function reducedGray(img: Img, width: number): Promise<{ gray: Uint8Array; w: number; h: number }> {
  const { createCanvas } = await import("@napi-rs/canvas");
  // Réduction par moitiés : d'un seul coup, des lettres entières seraient sautées.
  let [w, h] = [img.width, img.height];
  let from: Parameters<ReturnType<ReturnType<typeof createCanvas>["getContext"]>["drawImage"]>[0] = img;
  while (w > width) {
    const to = Math.max(width, Math.ceil(w / 2));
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
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  return { gray, w, h };
}

/** Bandes d'écriture non lues d'une image de page ; `single` : aussi les mots isolés, comme un montant dans sa case. */
export async function unreadIn(path: string, words: Box[], single = false): Promise<Box[]> {
  const img = await loadImageSafe(await readFile(path)).catch(() => null);
  if (!img) return [];
  const { gray, w, h } = await reducedGray(img, WIDTH);
  return single ? unreadLines(bareWords(gray, w, h), w, h, words, SHORT) : unreadLines(gray, w, h, words);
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
  // Un « mot » haut comme plusieurs lignes est un coin de table, pas de l'écriture.
  const weak = words
    .filter((w) => w.conf < GUESSED && /\p{L}{3}/u.test(w.text) && w.box.h < HIGH * img.width)
    .map(place);
  // Un mot isolé n'est signalé que sur la ligne d'un mot lu : ailleurs, c'est une tache ou le bord de la table.
  const alone = (await unreadIn(path, read, true)).filter(
    (b) =>
      b.x0 > 0 &&
      b.x1 < 1 &&
      read.some((r) => (b.y0 + b.y1) / 2 > r.y0 && (b.y0 + b.y1) / 2 < r.y1 && r.y1 - r.y0 < 3 * (b.y1 - b.y0)),
  );
  return [...(await unreadIn(path, read)), ...uncovered(weak, read), ...uncovered(alone, weak)];
}

/** Mots isolés laissés de côté par une lecture (un montant seul dans sa case), en points de l'image : à relire autrement. */
export async function missedIn(path: string, words: OcrWord[]): Promise<OcrWord["box"][]> {
  const img = readImageHeader(await readFile(path));
  if (!img) return [];
  const { width: w, height: h } = img;
  const read = words
    .filter((x) => x.conf >= GUESSED)
    .map(({ box: b }) => ({ x0: b.x / w, y0: b.y / h, x1: (b.x + b.w) / w, y1: (b.y + b.h) / h }));
  return (await unreadIn(path, read, true)).map((b) => ({
    x: b.x0 * w,
    y: b.y0 * h,
    w: (b.x1 - b.x0) * w,
    h: (b.y1 - b.y0) * h,
  }));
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
