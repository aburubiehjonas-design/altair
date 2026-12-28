/**
 * AltairPDF, « PDF en Word » : une grille de mots remise en tableau Word. Règles pures.
 */
import { numeric, toRows, type Grid, type GridRow, type PlacedWord } from "./rows";
import type { Align, Para, Table, TableCell } from "./docx";
import { boxOf, cx, median } from "./word-layout";
import { paragraph, split, type Couleurs, type Textes } from "./word-paragraphs";

/** Word refuse d'ouvrir un tableau de plus de 63 colonnes : les dernières se partagent la même. */
export function narrow(g: Grid): Grid {
  const last = 62;
  if (g.xs.length <= last + 2) return g;
  const rows = g.rows.map((r): GridRow => {
    const kept = r.cells.filter((c) => c.col < last).map((c) => ({ ...c, span: Math.min(c.span, last - c.col) }));
    const words = r.cells.filter((c) => c.col >= last).flatMap((c) => c.words);
    return { ...r, cells: [...kept, { col: last, span: 1, start: true, words }] };
  });
  return { ...g, xs: [...g.xs.slice(0, last + 1), g.xs.at(-1)!], rows };
}

/** Alignement d'une colonne : le bord que partagent le plus de ses textes ; seul, un nombre va à droite. */
function columnAlign(cells: PlacedWord[][], from: number, to: number): Align {
  const boxes = cells.flatMap((c) => toRows(c).map((l) => boxOf(l.cells.flatMap((x) => x.words))));
  if (boxes.length > 1) {
    const votes = (pick: (b: (typeof boxes)[number]) => number) => {
      const m = median(boxes.map(pick));
      return boxes.filter((b) => Math.abs(pick(b) - m) < 1.5).length;
    };
    const [l, c, e] = [votes((b) => b.x0), votes(cx), votes((b) => b.x1)];
    return l >= Math.max(c, e) ? "left" : e >= c ? "right" : "center";
  }
  const text = cells[0]?.map((w) => w.text).join(" ") ?? "";
  return numeric(text.replace(/[€%]/g, "")) && cx(boxes[0]!) > (from + to) / 2 ? "right" : "left";
}

/** Un intitulé centré au-dessus d'une colonne calée à gauche garde son propre alignement. */
function cellAlign(words: PlacedWord[], from: number, to: number, column: Align): Align {
  if (!words.length || column === "center") return column;
  const b = boxOf(words);
  const [l, r] = [b.x0 - from, to - b.x1];
  return Math.min(l, r) > 5 && Math.abs(l - r) < 2 ? "center" : column;
}

function cellOf(words: PlacedWord[], from: number, to: number, top: number, align: Align, t: Textes): Para[] {
  if (!words.length) return [];
  let bottom = top;
  return split(
    toRows(words).map((l) => l.cells.flatMap((c) => c.words)),
    0,
    t,
  ).map((lines) => {
    const p = paragraph(lines, from, to, true, t);
    const box = boxOf(lines.flat());
    const before = Math.max(0, box.y0 - bottom);
    bottom = box.y1;
    // 1,5 point : la marge intérieure des cases.
    const left = align === "left" ? Math.max(0, box.x0 - from - 1.5) : 0;
    const right = align === "right" ? Math.max(0, to - box.x1 - 1.5) : 0;
    // Une ligne seule le reste : un rien de largeur en plus évite « 1 » puis « 234,50 » en dessous.
    const spare =
      lines.length === 1
        ? { left: align === "right" ? -4 : left, right: align === "left" ? -4 : right }
        : { left, right };
    return { ...p, align, first: 0, before, ...spare };
  });
}

/** Texte plus haut que sa ligne de tableau : ses espaces, puis son interligne se resserrent, la ligne ne grandit pas. */
function fitted(content: Para[], height: number): Para[] {
  const rows = (p: Para) => Math.max(1, p.rows ?? 1);
  const tall = content.reduce((n, p) => n + p.line * rows(p), 0);
  const spaces = content.reduce((n, p) => n + p.before, 0);
  if (tall + spaces <= height || !content.length) return content;
  const [air, tight] = [spaces ? Math.max(0, height - tall) / spaces : 0, Math.min(1, height / tall)];
  return content.map((p) => {
    const least = Math.max(...p.runs.map((x) => x.size));
    return { ...p, before: p.before * Math.min(1, air), line: Math.min(p.line, Math.max(p.line * tight, least)) };
  });
}

export function tableOf(
  g: Grid,
  borders: boolean,
  body: number,
  start: number,
  shade: Couleurs["shade"],
  t: Textes,
): Table {
  // Trait doublé : la bande vide entre les deux n'est pas une ligne.
  const lines = g.rows.filter((x, i) => {
    const goesOn = (col: number) => g.rows[i + 1]?.cells.find((n) => n.col === col)?.start === false;
    return x.y1 - x.y0 > body * 0.5 || x.cells.some((c) => c.words.length || (c.start && goesOn(c.col)));
  });
  const continues = (r: number, col: number) => {
    const next = lines[r + 1]?.cells.find((c) => c.col === col);
    return !!next && !next.start;
  };
  const aligns = g.xs.slice(1).map((to, col) => {
    const own = g.rows.flatMap((x) => x.cells).filter((c) => c.col === col && c.span === 1 && c.words.length);
    return own.length
      ? columnAlign(
          own.map((c) => c.words),
          g.xs[col]!,
          to,
        )
      : "left";
  });
  const rows = lines.map((row: GridRow, r) => ({
    // Word ajoute l'épaisseur du trait à la hauteur de la ligne.
    height: Math.max(4, row.y1 - row.y0 - (borders ? 0.5 : 0)),
    cells: row.cells.map((c): TableCell => {
      const [x0, x1] = [g.xs[c.col]!, g.xs[c.col + c.span]!];
      const column = c.span === 1 ? aligns[c.col]! : c.words.length ? columnAlign([c.words], x0, x1) : "left";
      const align = borders ? cellAlign(c.words, x0, x1, column) : column;
      const down = !c.start ? "more" : continues(r, c.col) ? "start" : null;
      return {
        span: c.span,
        down,
        content: down
          ? cellOf(c.words, x0, x1, row.y0, align, t)
          : fitted(cellOf(c.words, x0, x1, row.y0, align, t), row.y1 - row.y0 - 0.5),
        shade: shade({ x0: x0 + 1, y0: row.y0 + 1, x1: x1 - 1, y1: row.y1 - 1 }),
      };
    }),
  }));
  const left = Math.max(0, g.xs[0]! - start);
  return { kind: "table", left, cols: g.xs.slice(1).map((x, i) => x - g.xs[i]!), rows, borders, before: 0 };
}
