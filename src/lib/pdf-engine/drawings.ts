/**
 * AltairPDF, « PDF en Word » : dessins faits de traits et d'aplats (logo, graphique, signature), repérés sur la page rendue
 * pour être repris en image (chantier 20, tour 11). Règles pures.
 *
 * Un cadre ou un bandeau de couleur autour d'un texte n'est pas un dessin : il est rendu à part, et son texte reste
 * modifiable. Un filet ou un tableau est laissé à la mise en page.
 */
import type { Raster } from "./page-raster";
import type { PlacedWord } from "./rows";
import type { Rules } from "./ruled";

export type Box = { x0: number; y0: number; x1: number; y1: number };
/** Encadré ou bandeau : fond « rrggbb » (null s'il est celui de la page), avec ou sans trait autour. */
export type Panel = Box & { shade: string | null; framed: boolean };

/** Côté d'un carreau, en points de l'image : la page est lue carreau par carreau. */
const CELL = 3;
/** Plus petit côté d'un dessin, en points du PDF : en dessous, une puce ou un filet. */
const SMALLEST = 12;
/** Au-delà, ce n'est plus l'étiquette d'un graphique mais du texte à garder modifiable. */
const LABEL = 40;
const MOST_LABELS = 80;

const inside = (w: PlacedWord, b: Box) => {
  const [x, y] = [(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2];
  return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
};
const meet = (a: Box, b: Box, near = 0) =>
  a.x0 - near < b.x1 && b.x0 - near < a.x1 && a.y0 - near < b.y1 && b.y0 - near < a.y1;
const union = (a: Box, b: Box): Box => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

/**
 * Dessins d'une page, en points. `skip` : zones déjà reprises (images, tableaux). `tolerance` : écart de couleur avec le
 * papier, plus large pour un scan dont le papier n'est jamais uni.
 */
export function findDrawings(
  page: Raster,
  scale: number,
  lines: PlacedWord[][],
  rules: Rules | undefined,
  skip: Box[],
  paper: string | null,
  tolerance = 12,
): { drawings: Box[]; panels: Panel[] } {
  if (page.per !== 3) return { drawings: [], panels: [] };
  const words = lines.flat();
  const [cols, rows] = [Math.ceil(page.width / CELL), Math.ceil(page.height / CELL)];
  const hidden = new Uint8Array(cols * rows);
  const cover = (b: Box, by: number, value = 1) => {
    const at = (v: number, most: number) => Math.min(most, Math.max(0, Math.floor((v * scale) / CELL)));
    for (let y = at(b.y0 - by, rows - 1); y <= at(b.y1 + by, rows - 1); y++)
      for (let x = at(b.x0 - by, cols - 1); x <= at(b.x1 + by, cols - 1); x++) hidden[y * cols + x] = value;
  };
  for (const b of skip) cover(b, 2);
  for (const w of words) cover(w, 1);
  const straight = new Uint8Array(cols * rows);
  const line = (b: Box) => {
    const at = (v: number, most: number) => Math.min(most, Math.max(0, Math.floor((v * scale) / CELL)));
    for (let y = at(b.y0 - 1, rows - 1); y <= at(b.y1 + 1, rows - 1); y++)
      for (let x = at(b.x0 - 1, cols - 1); x <= at(b.x1 + 1, cols - 1); x++) straight[y * cols + x] = 1;
  };
  for (const r of rules?.across ?? []) line({ x0: r.from, x1: r.to, y0: r.at, y1: r.at });
  for (const r of rules?.down ?? []) line({ x0: r.at, x1: r.at, y0: r.from, y1: r.to });

  const colorAt = (x: number, y: number) => {
    const i = (y * page.width + x) * 3;
    return (page.data[i]! << 16) | (page.data[i + 1]! << 8) | page.data[i + 2]!;
  };
  const far = (a: number, b: number) =>
    Math.max(
      Math.abs((a >> 16) - (b >> 16)),
      Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)),
      Math.abs((a & 255) - (b & 255)),
    ) > tolerance;

  type Cells = { x0: number; y0: number; x1: number; y1: number };
  /** Taches d'encre d'une zone, sur un fond donné ; les carreaux voisins à deux près se rejoignent. */
  const blots = (zone: Cells, ground: number) => {
    const wide = zone.x1 - zone.x0 + 1;
    const ink = new Uint8Array(wide * (zone.y1 - zone.y0 + 1));
    for (let y = zone.y0; y <= zone.y1; y++)
      for (let x = zone.x0; x <= zone.x1; x++) {
        if (hidden[y * cols + x]) continue;
        let n = 0;
        for (let py = y * CELL; py < Math.min(page.height, (y + 1) * CELL); py++)
          for (let px = x * CELL; px < Math.min(page.width, (x + 1) * CELL); px++)
            if (far(colorAt(px, py), ground)) n++;
        // Un point isolé est une poussière de scan.
        if (n > (tolerance > 12 ? 2 : 0)) ink[(y - zone.y0) * wide + x - zone.x0] = 1;
      }
    const found: { box: Cells; cells: number; bent: number }[] = [];
    for (let k = 0; k < ink.length; k++) {
      if (ink[k] !== 1) continue;
      const stack = [k];
      ink[k] = 2;
      const box = { x0: cols, y0: rows, x1: 0, y1: 0 };
      let [cells, bent] = [0, 0];
      while (stack.length) {
        const c = stack.pop()!;
        const [x, y] = [(c % wide) + zone.x0, Math.floor(c / wide) + zone.y0];
        cells++;
        if (!straight[y * cols + x]) bent++;
        box.x0 = Math.min(box.x0, x);
        box.x1 = Math.max(box.x1, x);
        box.y0 = Math.min(box.y0, y);
        box.y1 = Math.max(box.y1, y);
        for (let ny = Math.max(zone.y0, y - 2); ny <= Math.min(zone.y1, y + 2); ny++)
          for (let nx = Math.max(zone.x0, x - 2); nx <= Math.min(zone.x1, x + 2); nx++) {
            const n = (ny - zone.y0) * wide + nx - zone.x0;
            if (ink[n] === 1) {
              ink[n] = 2;
              stack.push(n);
            }
          }
      }
      found.push({ box, cells, bent });
    }
    return found;
  };
  const points = (b: Cells): Box => ({
    x0: (b.x0 * CELL) / scale,
    y0: (b.y0 * CELL) / scale,
    x1: ((b.x1 + 1) * CELL) / scale,
    y1: ((b.y1 + 1) * CELL) / scale,
  });
  /** Couleur d'un aplat rectangulaire : celle de presque tout son pourtour. */
  const panel = (b: Cells): number | null => {
    const [x0, y0] = [b.x0 * CELL + CELL, b.y0 * CELL + CELL];
    const [x1, y1] = [Math.min(page.width, b.x1 * CELL) - 1, Math.min(page.height, b.y1 * CELL) - 1];
    if (x1 <= x0 || y1 <= y0) return null;
    const edge: number[] = [];
    for (let x = x0; x <= x1; x++) edge.push(colorAt(x, y0), colorAt(x, y1));
    for (let y = y0; y <= y1; y++) edge.push(colorAt(x0, y), colorAt(x1, y));
    const main = [...edge].sort((a, c) => a - c)[Math.floor(edge.length / 2)]!;
    return edge.filter((c) => !far(c, main)).length > 0.9 * edge.length ? main : null;
  };

  const near = (a: number, b: number) => Math.abs(a - b) < 3;
  const covers = (r: { from: number; to: number }, a: number, b: number) => r.from < a + 4 && r.to > b - 4;
  /** Traits sur les quatre côtés. */
  const framed = (b: Box) =>
    [b.y0, b.y1].every((y) => rules?.across.some((r) => near(r.at, y) && covers(r, b.x0, b.x1))) &&
    [b.x0, b.x1].every((x) => rules?.down.some((r) => near(r.at, x) && covers(r, b.y0, b.y1)));

  const found: Box[] = [];
  const panels: Panel[] = [];
  const look = (zone: Cells, ground: number, deep: number) => {
    for (const { box, cells, bent } of blots(zone, ground)) {
      const b = points(box);
      const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
      const least = tolerance > 12 ? SMALLEST * 1.7 : SMALLEST;
      if (w < least || h < least) continue;
      const around = framed(b);
      if (around && !deep && bent < 0.12 * cells) panels.push({ ...b, shade: null, framed: true });
      // Cadre ou filets seuls.
      if (bent < 6 || bent < 0.12 * cells) continue;
      const color = panel(box);
      const scan = tolerance > 12;
      const flat = color !== null && far(color, ground);
      if (flat && deep < 2 && (words.some((x) => inside(x, b)) || w * h > 20_000 || Math.max(w / h, h / w) > 6)) {
        // Bandeau : son texte reste du texte, et l'on cherche les dessins posés dessus.
        if (!deep) panels.push({ ...b, shade: color.toString(16).padStart(6, "0"), framed: around });
        look({ x0: box.x0 + 1, y0: box.y0 + 1, x1: box.x1 - 1, y1: box.y1 - 1 }, color, deep + 1);
        continue;
      }
      // Aplat d'un scan un peu penché : un reste de bandeau, pas un dessin.
      if (flat && scan) continue;
      if (w * h > 0.7 * ((page.width * page.height) / scale ** 2)) continue;
      found.push(b);
    }
  };
  look({ x0: 0, y0: 0, x1: cols - 1, y1: rows - 1 }, paper ? parseInt(paper, 16) : 0xffffff, 0);

  // Les morceaux d'un même dessin (lettres d'un logo, barres d'un graphique) se rejoignent.
  const joined: Box[] = [];
  for (let next of found) {
    for (let i = joined.findIndex((b) => meet(b, next, 6)); i >= 0; i = joined.findIndex((b) => meet(b, next, 6)))
      next = union(next, joined.splice(i, 1)[0]!);
    joined.push(next);
  }
  const tall = words.map((w) => w.y1 - w.y0).sort((a, b) => a - b)[Math.floor(words.length / 2)] ?? 0;
  const textOf = (l: PlacedWord[]) => l.map((w) => w.text).join(" ");
  const drawings = joined
    .map((b) => {
      // Un axe : les graduations écrites juste à côté font partie du graphique.
      const axis =
        rules?.across.some(
          (r) =>
            r.at > b.y0 - 2 && r.at < b.y1 + 2 && Math.min(r.to, b.x1) - Math.max(r.from, b.x0) > 0.6 * (b.x1 - b.x0),
        ) ||
        rules?.down.some(
          (r) =>
            r.at > b.x0 - 2 && r.at < b.x1 + 2 && Math.min(r.to, b.y1) - Math.max(r.from, b.y0) > 0.6 * (b.y1 - b.y0),
        );
      if (!axis) return b;
      let wide = b;
      for (const l of lines)
        for (const w of l) {
          const [x, y] = [(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2];
          const under = y > b.y1 && w.y0 < b.y1 + 12 && x > b.x0 - 6 && x < b.x1 + 6;
          const beside = x < b.x0 && w.x1 > b.x0 - 14 && y > b.y0 - 6 && y < b.y1 + 6;
          if ((under && textOf(l).length < 60) || (beside && textOf(l).length < 16)) wide = union(wide, w);
        }
      return wide;
    })
    .filter((b) => {
      const held = lines.map((l) => l.filter((w) => inside(w, b))).filter((l) => l.length);
      // Un titre ou une phrase sur un décor : le texte prime, le décor est laissé.
      return (
        held.length <= MOST_LABELS &&
        held.every((l) => textOf(l).length <= LABEL && l.every((w) => w.y1 - w.y0 < 1.6 * tall))
      );
    });
  return { drawings, panels };
}

/** Mots pris dans l'image d'un dessin. */
export const drawnWords = (words: PlacedWord[], drawings: Box[]) =>
  new Set(words.filter((w) => drawings.some((b) => inside(w, b))));
