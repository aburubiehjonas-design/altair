/**
 * AltairPDF : couleur du fond, couleur et graisse du texte d'une page scannée, mesurées sur l'image (chantier 20, tour 12).
 * Règles pures.
 */
import type { Raster } from "./page-raster";

type Rgb = [number, number, number];
type Box = { x0: number; y0: number; x1: number; y1: number };
export type Ink = {
  /** Fond sous le texte. */
  paper: Rgb;
  /** Couleur du texte, en hexadécimal. */
  color: string;
  /** Épaisseur des traits, en points de l'image. */
  stem: number;
};

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const gap = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
export const hex = (c: Rgb) => c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/** Un scan rend le noir gris foncé et le blanc cassé : ils redeviennent francs. Une vraie couleur est gardée. */
function frank(c: Rgb, darkPaper: boolean): string {
  const [low, high] = [Math.min(...c), Math.max(...c)];
  if (high - low >= 48) return hex(c.map((v) => Math.min(255, Math.round(v / 8) * 8)) as Rgb);
  if (darkPaper) return low > 150 ? "ffffff" : hex(c);
  return high < 140 ? "000000" : hex(c);
}

/** Papier grisé ou jauni d'un scan ramené au blanc, sur place. Une page à fond coloré ou sombre n'est pas touchée. */
export function whiten(page: Raster): void {
  const levels = Array.from({ length: page.per }, (_, c) => {
    const seen: number[] = [];
    for (let i = c; i < page.data.length; i += page.per * 97) seen.push(page.data[i]!);
    seen.sort((a, b) => a - b);
    return seen[Math.floor(seen.length * 0.6)] ?? 255;
  });
  if (Math.min(...levels) < 200 || Math.max(...levels) - Math.min(...levels) > 24) return;
  for (let i = 0; i < page.data.length; i++)
    page.data[i] = Math.min(255, (page.data[i]! * 255) / (levels[i % page.per]! - 6));
}

/** `scale` : points de l'image par point du PDF. null si la zone est vide ou hors de l'image. */
export function inkOf(page: Raster, scale: number, b: Box): Ink | null {
  const [x0, x1] = [Math.max(0, Math.round(b.x0 * scale)), Math.min(page.width, Math.round(b.x1 * scale))];
  const [y0, y1] = [Math.max(0, Math.round(b.y0 * scale)), Math.min(page.height, Math.round(b.y1 * scale))];
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const at = (x: number, y: number): Rgb => {
    const i = (y * page.width + x) * page.per;
    return page.per === 1
      ? [page.data[i]!, page.data[i]!, page.data[i]!]
      : [page.data[i]!, page.data[i + 1]!, page.data[i + 2]!];
  };
  const seen: Rgb[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) seen.push(at(x, y));
  // Le fond se lit autour du mot : dedans, l'encre d'un scan flou couvre jusqu'à la moitié des points.
  const around: Rgb[] = [];
  const far = Math.max(2, Math.round((y1 - y0) * 0.12));
  for (let d = 1; d <= far; d++) {
    for (let x = x0; x < x1; x++) {
      if (y0 - d >= 0) around.push(at(x, y0 - d));
      if (y1 - 1 + d < page.height) around.push(at(x, y1 - 1 + d));
    }
    for (let y = y0; y < y1; y++) {
      if (x0 - d >= 0) around.push(at(x0 - d, y));
      if (x1 - 1 + d < page.width) around.push(at(x1 - 1 + d, y));
    }
  }
  const paper = [0, 1, 2].map((c) => median(around.map((p) => p[c]!))) as Rgb;
  const gaps = seen.map((p) => gap(p, paper));
  const most = [...gaps].sort((a, z) => a - z)[Math.floor(gaps.length * 0.96)]!;
  if (most < 90) return null;
  const deep = seen.filter((_, i) => gaps[i]! > most * 0.8);
  const mean = [0, 1, 2].map((c) => deep.reduce((n, p) => n + p[c]!, 0) / deep.length) as Rgb;
  const runs: number[] = [];
  const wide = x1 - x0;
  for (let i = 0, run = 0; i < gaps.length; i++) {
    // Bords adoucis comptés pour leur part : l'épaisseur se mesure plus finement que le point.
    const part = Math.min(1, gaps[i]! / most);
    if (part > 0.25) run += part;
    if (run && (part <= 0.25 || i % wide === wide - 1)) {
      runs.push(run);
      run = 0;
    }
  }
  return { paper, color: frank(mean, Math.max(...paper) < 140), stem: median(runs) };
}
