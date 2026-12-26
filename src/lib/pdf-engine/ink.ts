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
/** Valeur au rang `n` d'un compte par valeur : la même qu'après un tri de tous les points. */
function ranked(counts: Uint32Array, n: number): number {
  let seen = 0;
  for (let v = 0; v < counts.length; v++) if ((seen += counts[v]!) > n) return v;
  return 0;
}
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
  const { per, data } = page;
  for (let c = 0; c < per; c++) {
    const lighter = Uint8Array.from({ length: 256 }, (_, v) => Math.min(255, (v * 255) / (levels[c]! - 6)));
    for (let i = c; i < data.length; i += per) data[i] = lighter[data[i]!]!;
  }
}

/** `scale` : points de l'image par point du PDF. null si la zone est vide ou hors de l'image. */
export function inkOf(page: Raster, scale: number, b: Box): Ink | null {
  const [x0, x1] = [Math.max(0, Math.round(b.x0 * scale)), Math.min(page.width, Math.round(b.x1 * scale))];
  const [y0, y1] = [Math.max(0, Math.round(b.y0 * scale)), Math.min(page.height, Math.round(b.y1 * scale))];
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  // Comptes par valeur plutôt que listes de points : un grand titre en couvre des millions (chantier 20, tour 46).
  const { data, width, per } = page;
  const [green, blue] = per === 1 ? [0, 0] : [1, 2];
  const around = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
  let near = 0;
  const border = (x: number, y: number) => {
    const i = (y * width + x) * per;
    around[0][data[i]!]!++;
    around[1][data[i + green]!]!++;
    around[2][data[i + blue]!]!++;
    near++;
  };
  // Le fond se lit autour du mot : dedans, l'encre d'un scan flou couvre jusqu'à la moitié des points.
  const far = Math.max(2, Math.round((y1 - y0) * 0.12));
  for (let d = 1; d <= far; d++) {
    for (let x = x0; x < x1; x++) {
      if (y0 - d >= 0) border(x, y0 - d);
      if (y1 - 1 + d < page.height) border(x, y1 - 1 + d);
    }
    for (let y = y0; y < y1; y++) {
      if (x0 - d >= 0) border(x0 - d, y);
      if (x1 - 1 + d < width) border(x1 - 1 + d, y);
    }
  }
  const paper = around.map((counts) => (near ? ranked(counts, near >> 1) : 0)) as Rgb;
  const wide = x1 - x0;
  const gaps = new Uint16Array(wide * (y1 - y0));
  const levels = new Uint32Array(766);
  for (let y = y0, k = 0; y < y1; y++)
    for (let x = x0, i = (y * width + x0) * per; x < x1; x++, i += per, k++) {
      const g =
        Math.abs(data[i]! - paper[0]) + Math.abs(data[i + green]! - paper[1]) + Math.abs(data[i + blue]! - paper[2]);
      gaps[k] = g;
      levels[g]!++;
    }
  const most = ranked(levels, Math.floor(gaps.length * 0.96));
  if (most < 90) return null;
  const sum: Rgb = [0, 0, 0];
  let deep = 0;
  for (let y = y0, k = 0; y < y1; y++)
    for (let x = x0, i = (y * width + x0) * per; x < x1; x++, i += per, k++) {
      if (gaps[k]! <= most * 0.8) continue;
      sum[0] += data[i]!;
      sum[1] += data[i + green]!;
      sum[2] += data[i + blue]!;
      deep++;
    }
  const mean = sum.map((v) => v / deep) as Rgb;
  const runs: number[] = [];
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
