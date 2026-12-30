/**
 * AltairPDF : page scannée posée de travers. Tesseract lit un texte penché de 3° au plus ; à 5° il perd quatre mots sur dix, à
 * 7° presque tous. L'inclinaison est mesurée sur la page entière, puis la page est redressée avant lecture.
 */
import { createCanvas, type Canvas, type Image } from "@napi-rs/canvas";

/** En dessous, la lecture n'y gagne rien. */
export const TILT_MIN = 2;
const TILT_MAX = 20;
/** Côté de l'image réduite où l'inclinaison se mesure. */
const SIDE = 800;
/** Un trait d'écriture est plus fin que cela, en points de l'image réduite ; une ombre ou le bord de la feuille, non. */
const STROKE = 6;
/** Écart de gris avec les deux côtés à partir duquel un point est de l'encre, claire ou foncée. */
const CONTRAST = 28;
const stands = (v: number, a: number, b: number) => v < Math.min(a, b) - CONTRAST || v > Math.max(a, b) + CONTRAST;
/** Les lignes doivent être nettement mieux rangées une fois redressées : une photo ou un dessin reste tel quel. */
const GAIN = 1.3;

/** Rangement des points d'encre en lignes (ou en colonnes, page couchée) quand la page est redressée de `deg`. Règle pure. */
function tidiness(points: Int32Array, deg: number, side = SIDE): number {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const [rows, cols] = [new Float64Array(4 * side), new Float64Array(4 * side)];
  for (let i = 0; i < points.length; i += 2) {
    const [x, y] = [points[i]!, points[i + 1]!];
    rows[Math.round(y * c - x * s) + 2 * side]!++;
    cols[Math.round(x * c + y * s) + 2 * side]!++;
  }
  const sharp = (h: Float64Array) => h.reduce((n, v, i) => n + (v - (h[i - 1] ?? 0)) ** 2, 0);
  return Math.max(sharp(rows), sharp(cols));
}

/** Inclinaison d'une page d'après ses points d'encre (x, y), en degrés dans le sens horaire ; 0 si elle est droite. Règle pure. */
export function tiltOfPoints(points: Int32Array): number {
  if (points.length < 400) return 0;
  const best = (from: number, to: number, step: number) => {
    let [at, top] = [0, -1];
    for (let d = from; d <= to + 1e-9; d += step) {
      const t = tidiness(points, d);
      if (t > top) [at, top] = [d, t];
    }
    return { at, top };
  };
  const rough = best(-TILT_MAX, TILT_MAX, 0.5);
  if (Math.abs(rough.at) < TILT_MIN || Math.abs(rough.at) >= TILT_MAX) return 0;
  const fine = best(rough.at - 0.5, rough.at + 0.5, 0.1);
  return fine.top > GAIN * tidiness(points, 0) ? Math.round(fine.at * 10) / 10 : 0;
}

/** Sous cette pente, une ligne qui traverse la page reste à sa hauteur : redresser n'apporterait rien. */
const SLIGHT_MIN = 0.2;
/** Une page un peu penchée doit être nettement mieux rangée une fois redressée ; ses lignes en trop peu de points ne prouvent rien. */
const SLIGHT_GAIN = 1.26;
/** Une pente d'un demi-degré se perd dans une petite image ; points regardés, au plus. */
const [SLIGHT_SIDE, SLIGHT_POINTS] = [2 * SIDE, 100_000];

/**
 * Petite pente d'une page que la lecture supporte, en degrés dans le sens horaire ; 0 si elle est droite ou bien plus penchée.
 * Un montant au bout de sa ligne est alors plus haut ou plus bas que son libellé, et un tableau perd ses lignes. Règle pure.
 */
export function slightTiltOf(points: Int32Array): number {
  if (points.length < 2000) return 0;
  let [at, top] = [0, -1];
  for (let i = -TILT_MIN * 10; i <= TILT_MIN * 10; i++) {
    const t = tidiness(points, i / 10, SLIGHT_SIDE);
    if (t > top) [at, top] = [i / 10, t];
  }
  return Math.abs(at) < SLIGHT_MIN || Math.abs(at) >= TILT_MIN || top < SLIGHT_GAIN * tidiness(points, 0, SLIGHT_SIDE)
    ? 0
    : at;
}

export function slightTilt(img: Image | Canvas): number {
  return slightTiltOf(thinned(inkPoints(img, SLIGHT_SIDE)));
}

/** Assez de points pour mesurer une pente, sans dépasser `SLIGHT_POINTS`. */
function thinned(all: Int32Array): Int32Array {
  const every = Math.ceil(all.length / 2 / SLIGHT_POINTS);
  return every > 1 ? all.filter((_, i) => (i >> 1) % every === 0) : all;
}

/** Inclinaison d'une image de page ; seuls les traits fins comptent, ni une ombre ni le bord d'une table. */
export const tiltOfImage = (img: Image) => tiltOfPoints(inkPoints(img));

function inkPoints(img: Image | Canvas, side = SIDE): Int32Array {
  const stroke = (STROKE * side) / SIDE;
  const k = Math.min(1, side / Math.max(img.width, img.height));
  const [w, h] = [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))];
  const small = createCanvas(w, h).getContext("2d");
  small.imageSmoothingQuality = "high";
  small.drawImage(img, 0, 0, w, h);
  const px = small.getImageData(0, 0, w, h).data;
  const grey = (x: number, y: number) => px[(y * w + x) * 4 + 1]!;
  const points: number[] = [];
  // Le bord de la feuille et les coins vides d'une page déjà tournée ne sont pas des lignes de texte.
  const edge = Math.max(stroke, Math.round(0.02 * Math.max(w, h)));
  for (let y = edge; y < h - edge; y++)
    for (let x = edge; x < w - edge; x++) {
      const v = grey(x, y);
      if (stands(v, grey(x - stroke, y), grey(x + stroke, y)) || stands(v, grey(x, y - stroke), grey(x, y + stroke)))
        points.push(x, y);
    }
  return Int32Array.from(points);
}

/** Taille d'une page de `w` sur `h` une fois tournée de `deg`, rien de coupé. Règle pure. */
export function tiltedSize(w: number, h: number, deg: number): { w: number; h: number } {
  const [c, s] = [Math.abs(Math.cos((deg * Math.PI) / 180)), Math.abs(Math.sin((deg * Math.PI) / 180))];
  return { w: Math.ceil(w * c + h * s), h: Math.ceil(w * s + h * c) };
}

/** Inverse de `tiltedSize` : taille de la page avant qu'elle soit redressée de `deg`. Règle pure. */
export function straightSize(w: number, h: number, deg: number): { w: number; h: number } {
  const [c, s] = [Math.abs(Math.cos((deg * Math.PI) / 180)), Math.abs(Math.sin((deg * Math.PI) / 180))];
  return { w: (w * c - h * s) / (c * c - s * s), h: (h * c - w * s) / (c * c - s * s) };
}

/** Image redressée de `deg`, agrandie pour ne rien couper ; les coins prennent la teinte du bord de la page. */
export function straighten(img: Image, deg: number) {
  const { w, h } = tiltedSize(img.width, img.height, deg);
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  const one = createCanvas(1, 1).getContext("2d");
  one.drawImage(img, 0, 0, img.width, Math.max(1, img.height * 0.01), 0, 0, 1, 1);
  const [r, v, b] = one.getImageData(0, 0, 1, 1).data;
  g.fillStyle = `rgb(${r},${v},${b})`;
  g.fillRect(0, 0, w, h);
  g.translate(w / 2, h / 2);
  g.rotate((-deg * Math.PI) / 180);
  g.drawImage(img, -img.width / 2, -img.height / 2);
  return c;
}

/** Cadre lu sur l'image redressée (fractions) → cadre droit dans l'image de départ de `w` sur `h` (fractions). Règle pure. */
export function untilt(b: { x0: number; y0: number; x1: number; y1: number }, w: number, h: number, deg: number) {
  const size = tiltedSize(w, h, deg);
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const corners = [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x0, b.y1],
    [b.x1, b.y1],
  ].map(([x, y]) => {
    const [dx, dy] = [(x! - 0.5) * size.w, (y! - 0.5) * size.h];
    return { x: (dx * c - dy * s) / w + 0.5, y: (dx * s + dy * c) / h + 0.5 };
  });
  const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)];
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
