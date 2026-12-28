/**
 * AltairPDF, « PDF en Word » : paragraphes, tableaux, images et encadrés d'une page, remis à leur place. Règles pures.
 */
import type { Panel } from "./drawings";
import type { PlacedWord } from "./rows";
import { ruledTables, type Rules } from "./ruled";
import type { Align, Item, Picture, Run, Table, TableCell } from "./docx";
import { MOST_STEPS, boxOf, cx, cy, looseTables, median, stepsOf, type WordPage } from "./word-layout";
import {
  brightness,
  lireTextes,
  onPaper,
  paragraph,
  sameStyle,
  split,
  type Couleurs,
  type Dessin,
  type Textes,
} from "./word-paragraphs";
import { narrow, tableOf } from "./word-tables";

type Marges = { left: number; right: number; top: number };
type Placed = { y0: number; y1: number; x0: number; x1: number; item: Item };

/** Ligne justifiée dont les mots sont très écartés : Poppler en fait autant de blocs, ou de lignes, que de mots. */
function wholeRows(blocks: PlacedWord[][][]): PlacedWord[][][] {
  const follows = (a: PlacedWord[], b: PlacedWord[]) => {
    const [l, n] = [a.at(-1)!, b[0]!];
    const tall = Math.min(l.y1 - l.y0, n.y1 - n.y0);
    return Math.abs(cy(l) - cy(n)) < 0.25 * tall && n.x0 > l.x1 - 1 && n.x0 - l.x1 < 1.8 * tall;
  };
  const out: PlacedWord[][][] = [];
  for (const block of blocks) {
    const lines: PlacedWord[][] = [];
    for (const l of block) {
      const last = lines.at(-1);
      if (!l.length) continue;
      if (last && follows(last, l)) last.push(...l);
      else lines.push([...l]);
    }
    const before = out.at(-1);
    if (lines.length === 1 && before?.length === 1 && follows(before[0]!, lines[0]!)) before[0]!.push(...lines[0]!);
    else if (lines.length) out.push(lines);
  }
  return out;
}

const textAt = (o: Placed) => (o.item.kind === "para" ? o.item.runs.map((r) => r.text).join("") : "");
/** Un paragraphe d'une seule ligne. */
const oneLine = (o: Placed) => o.item.kind === "para" && o.y1 - o.y0 < 1.6 * o.item.line;

/** Puce ou numéro écrits à part, devant leur texte : ils ouvrent le paragraphe, qui garde son retrait. */
function joinLabels(placed: Placed[], start: number): Placed[] {
  const out = new Set(placed);
  const spend = stepsOf(MOST_STEPS / 10);
  for (const label of placed) {
    if (label.item.kind !== "para" || !oneLine(label) || !/^\S{1,4}$/.test(textAt(label).trim())) continue;
    const tall = label.y1 - label.y0;
    if (!spend(placed.length)) break;
    let next: Placed | undefined;
    for (const o of placed) {
      if (o.x0 < label.x1 - 1 || (next && o.x0 >= next.x0)) continue;
      if (Math.abs(o.y0 - label.y0) < 0.6 * tall && o !== label && out.has(o)) next = o;
    }
    if (!next || next.item.kind !== "para" || next.x0 - label.x1 > 45 || textAt(next).length < 6) continue;
    if (Math.abs(next.item.first) > 2 || /\t/.test(textAt(next))) continue;
    const runs = label.item.runs.map((r, i, all) => (i === all.length - 1 ? { ...r, text: `${r.text.trim()}\t` } : r));
    next.item = {
      ...next.item,
      runs: [...runs, ...next.item.runs],
      align: next.item.align === "both" ? "both" : "left",
      left: Math.max(0, next.x0 - start),
      first: label.x0 - next.x0,
    };
    next.x0 = label.x0;
    next.y0 = Math.min(next.y0, label.y0);
    out.delete(label);
  }
  return [...out];
}

/** Ce qui se recouvre en largeur va dans la même colonne, de gauche à droite. */
function sideColumns(placed: Placed[]): { x0: number; x1: number; held: Placed[] }[] {
  const out: { x0: number; x1: number; held: Placed[] }[] = [];
  for (const o of [...placed].sort((a, b) => a.x0 - b.x0)) {
    const last = out.at(-1);
    if (last && o.x0 < last.x1 - 2) {
      last.held.push(o);
      last.x1 = Math.max(last.x1, o.x1);
    } else out.push({ x0: o.x0, x1: o.x1, held: [o] });
  }
  return out;
}

/** Colonnes au plus dans une même bande : au-delà, c'est un plan ou un semis d'étiquettes, laissé dans l'ordre de lecture. */
const MOST_COLUMNS = 6;
/** Éléments au plus dans une bande mise en colonnes, et dans la présentation simple : un logo et son titre, un pied. */
const MOST_BESIDE = 80;
const FEW_BESIDE = 6;

/**
 * Ce qui est écrit côte à côte y reste, dans un tableau sans trait qui va de `start` à `end` ; le reste se suit de haut en
 * bas. Sans cela, la colonne de droite se retrouvait sous celle de gauche, et la page débordait sur la suivante.
 */
export function sideBySide(placed: Placed[], start: number, end: number, most = MOST_BESIDE, depth = 0): Placed[] {
  const bands: Placed[][] = [];
  let low = -Infinity;
  for (const o of [...placed].sort((a, b) => a.y0 - b.y0)) {
    if (!bands.length || o.y0 >= low - Math.min(3, 0.25 * (o.y1 - o.y0))) bands.push([o]);
    else bands.at(-1)!.push(o);
    low = Math.max(low, o.y1);
  }
  const rank = new Map(placed.map((o, i) => [o, i]));
  const inOrder = (a: Placed, b: Placed) => rank.get(a)! - rank.get(b)!;
  return bands.flatMap((band) => {
    const columns = band.length > 1 && band.length <= most ? sideColumns(band) : [];
    // Trop mêlé pour des colonnes : l'ordre de lecture du PDF.
    if (columns.length < 2 || columns.length > MOST_COLUMNS) return [...band].sort(inOrder);
    const edges = [
      Math.min(start, columns[0]!.x0),
      ...columns.slice(1).map((c, i) => (columns[i]!.x1 + c.x0) / 2),
      Math.max(end, columns.at(-1)!.x1),
    ];
    const [y0, y1] = [Math.min(...band.map((o) => o.y0)), Math.max(...band.map((o) => o.y1))];
    const cells = columns.map((c, i): TableCell => {
      const [from, to] = [edges[i]!, edges[i + 1]!];
      c.held.sort(inOrder);
      const inner = depth ? c.held : sideBySide(c.held, from, to, most, depth + 1);
      let bottom = y0;
      const content = inner.map((o): Item => {
        const { item } = o;
        const spare = item.kind === "para" ? Math.max(0, item.line - (o.y1 - o.y0)) / 2 : 0;
        const before = Math.max(0, o.y0 - bottom - spare);
        bottom = Math.max(bottom, o.y1);
        // 1,5 point : la marge intérieure des cases.
        const [left, right] = [Math.max(0, o.x0 - from - 1.5), Math.max(0, to - o.x1 - 1.5)];
        if (item.kind === "table") return { ...item, before, left: Math.max(0, o.x0 - from) };
        if (item.kind === "image") return { ...item, before, align: "left", left };
        const body = left - Math.min(0, item.first);
        if (!oneLine(o)) {
          if (item.align === "both") return { ...item, before, left: body, right };
          if (item.align === "center")
            return { ...item, before, left: Math.max(0, left - 3), right: Math.max(0, right - 3) };
          if (item.align === "right") return { ...item, before, left: 0, right };
          return { ...item, before, left: body, right: 0 };
        }
        // Une date ou une adresse au bord droit y reste, même écrite dans une police un peu plus large.
        if (inner.length === 1 && i && right < left / 3)
          return { ...item, before, align: "right", left: 0, right, first: 0 };
        return { ...item, before, align: "left", left: body, right: -4 };
      });
      return { span: 1, down: null, content, shade: null };
    });
    const item: Table = {
      kind: "table",
      left: edges[0]! - start,
      cols: columns.map((_, i) => edges[i + 1]! - edges[i]!),
      rows: [{ height: y1 - y0, cells }],
      borders: false,
      before: 0,
    };
    return [{ x0: start, x1: end, y0, y1, item }];
  });
}

/** Textes clairs sans rien de foncé derrière eux : écrits dans une couleur qui se lit ; fond du paragraphe jamais répété. */
function readable(item: Item, shade: string | null, color: string): Item {
  if (item.kind === "table")
    return {
      ...item,
      rows: item.rows.map((r) => ({
        ...r,
        cells: r.cells.map((c) => ({ ...c, content: c.content.map((x) => readable(x, c.shade ?? shade, color)) })),
      })),
    };
  if (item.kind !== "para") return item;
  const behind = item.shade ?? shade;
  if (!item.runs.some((r) => r.back || (r.pale && !behind))) return item;
  const runs: Run[] = [];
  for (const { back, ...r } of item.runs) {
    const marked = back && back !== behind ? back : null;
    const next: Run = marked ? { ...r, back: marked } : r.pale && !behind ? { ...r, color } : r;
    const last = runs.at(-1);
    if (last && sameStyle(last, next)) last.text += next.text;
    else runs.push(next);
  }
  return { ...item, runs };
}

/** Chaque bloc de texte hors des tableaux, en paragraphes. */
function placerTextes(
  page: WordPage,
  taken: ReadonlySet<PlacedWord>,
  margin: Marges,
  raster: Dessin | undefined,
  couleurs: Couleurs,
  t: Textes,
): Placed[] {
  const { shade } = couleurs;
  const placed: Placed[] = [];
  const frames = page.blocks.map((o) => boxOf(o.flat()));
  const beyond = stepsOf(MOST_STEPS / 4);
  for (const block of wholeRows(page.blocks)) {
    const lines = block.map((l) => l.filter((w) => !taken.has(w))).filter((l) => l.length);
    if (!lines.length) continue;
    // Colonne de journal : le texte reprend toute la largeur, ses retraits ne sont pas ceux de la page.
    const at = boxOf(lines.flat());
    const others = beyond(frames.length) ? frames : [];
    const beside = others.some(
      (b) =>
        Math.min(b.y1, at.y1) - Math.max(b.y0, at.y0) > 0.5 * Math.min(b.y1 - b.y0, at.y1 - at.y0) &&
        (b.x0 > at.x1 || b.x1 < at.x0),
    );
    const across = others.flatMap((b) => (b.x0 > at.x1 && b.y1 > at.y0 && b.y0 < at.y1 ? [b.x0] : []));
    for (const p of split(lines, Math.min(page.w - margin.right, ...across), t)) {
      const box = boxOf(p.flat());
      const marked = p.flat().some((w) => t.styles.get(w)!.back) && p.flat().some((w) => onPaper(w, raster, couleurs));
      const [from, to] = beside ? [at.x0, at.x1] : [margin.left, page.w - margin.right];
      placed.push({ ...box, item: { ...paragraph(p, from, to, false, t), shade: marked ? null : shade(box) } });
    }
  }
  return placed;
}

function inserer(placed: Placed[], p: Placed) {
  const i = placed.findIndex((o) => cy(o) > p.y0 && o.y0 >= p.y0 - 2);
  placed.splice(i < 0 ? placed.length : i, 0, p);
}

function placerImages(placed: Placed[], page: WordPage, margin: Marges) {
  for (const m of page.images) {
    const room = page.w - margin.left - margin.right;
    const fit = Math.min(1, room / m.w, (page.h * 0.95 - margin.top) / m.h);
    const [l, r] = [m.x - margin.left, page.w - margin.right - m.x - m.w];
    const align: Align = Math.abs(l - r) < room * 0.05 ? "center" : r < l / 3 ? "right" : "left";
    const item: Picture = {
      kind: "image",
      bytes: m.bytes,
      alt: m.alt,
      ext: m.ext,
      w: m.w * fit,
      h: m.h * fit,
      align,
      left: align === "left" && fit === 1 ? Math.max(0, l) : 0,
      before: 0,
    };
    inserer(placed, { x0: m.x, x1: m.x + m.w, y0: m.y, y1: m.y + m.h, item });
  }
}

/** Logo et titre côte à côte sur un bandeau. */
function enBandeau(only: Table, whole: Placed, f: Panel, inside: Placed[], start: number) {
  const [row, top] = [only.rows[0]!, whole.y0 - f.y0];
  row.height = f.y1 - f.y0;
  row.cells = row.cells.map((c) => ({
    ...c,
    shade: f.shade,
    content: c.content.map((x, i) => ({
      ...x,
      before: i ? x.before : x.before + top,
      ...(x.kind === "para" ? { shade: null } : {}),
    })),
  }));
  if (!inside.includes(whole)) only.left = Math.max(0, f.x0 - start);
}

/** Ce qui tient dans l'encadré `f` y entre ; la liste revient telle quelle si ce n'en est pas un. */
function encadrer(placed: Placed[], f: Panel, page: WordPage, margin: Marges, most: number): Placed[] {
  const inside = placed.filter((o) => cx(o) > f.x0 && cx(o) < f.x1 && cy(o) > f.y0 && cy(o) < f.y1);
  // Un tableau plus large que le cadre n'est pas dedans : il y serait coupé.
  if (inside.some((o) => o.item.kind === "table" && (o.x0 < f.x0 - 6 || o.x1 > f.x1 + 6))) return placed;
  const held = sideBySide(inside, f.x0, f.x1, most, 1);
  const lone = held.every((o, i) => !(o.item.kind === "table" && o.item.borders) && (!i || o.y0 > held[i - 1]!.y1 - 3));
  const only = held.length === 1 ? held[0]!.item : null;
  if (only?.kind === "table" && !only.borders && only.rows.length === 1 && f.shade) {
    const whole = held[0]!;
    enBandeau(only, whole, f, inside, margin.left);
    placed.splice(placed.indexOf(inside[0]!), 0, { ...whole, y0: f.y0, y1: f.y1 });
    return placed.filter((o) => !inside.includes(o));
  }
  // Le cadre de toute une page, ou d'un tableau, n'est pas un encadré.
  if (!held.length || !lone || f.y1 - f.y0 > page.h * 0.6) return placed;
  let low = f.y0;
  const content = held.map((o) => {
    const { item } = o;
    const spare = item.kind === "para" ? Math.max(0, item.line - (o.y1 - o.y0)) / 2 : 0;
    const before = Math.max(0, o.y0 - low - spare);
    low = o.y1;
    if (item.kind === "table") return { ...item, before, left: Math.max(0, o.x0 - f.x0) };
    const [left, right] =
      item.align === "center" ? [0, 0] : [Math.max(0, o.x0 - f.x0 - 1.5), Math.max(0, f.x1 - o.x1 - 1.5)];
    if (item.kind === "image") return { ...item, before, left: item.align === "left" ? left : 0 };
    const first = Math.min(0, item.first);
    return {
      ...item,
      ...{ before, first, shade: null, left: left - first },
      right: item.align === "both" || item.align === "right" ? right : 0,
    };
  });
  placed.splice(placed.indexOf(inside[0]!), 0, {
    ...f,
    item: {
      kind: "table",
      left: Math.max(0, f.x0 - margin.left),
      cols: [f.x1 - f.x0],
      rows: [{ height: f.y1 - f.y0, cells: [{ span: 1, down: null, content, shade: f.shade }] }],
      borders: f.framed,
      before: 0,
    },
  });
  return placed.filter((o) => !inside.includes(o));
}

/** L'espace d'origine entre deux éléments, sauf quand la lecture remonte (colonne suivante). */
function espacer(placed: Placed[], top: number) {
  let bottom = top;
  for (const p of placed) {
    const gap = p.y0 - bottom;
    const spare = p.item.kind === "para" ? Math.max(0, p.item.line - (p.y1 - p.y0)) / 2 : 0;
    p.item.before = gap > 0 ? Math.max(0, gap - spare) : gap < -20 ? 8 : 0;
    bottom = p.y1;
  }
}

/** Une page en éléments Word, posés entre `left` et `right` (marges de la page). */
export function pageItems(
  page: WordPage,
  rules: Rules | undefined,
  raster: Dessin | undefined,
  margin: Marges,
  /** Présentation simple : les colonnes se suivent au lieu d'être côte à côte. */
  simple = false,
): Item[] {
  const most = simple ? FEW_BESIDE : MOST_BESIDE;
  const words = page.blocks.flat(2);
  const body = median(words.map((w) => w.y1 - w.y0));
  const { t, couleurs } = lireTextes(page, words, body, raster);

  const grids = (rules ? ruledTables(words, rules) : []).map((g) => ({ g: narrow(g), borders: true }));
  const taken = new Set(grids.flatMap(({ g }) => [...g.words]));
  grids.push(
    ...looseTables(
      words.filter((w) => !taken.has(w)),
      page.w - margin.right,
    ).map((g) => ({ g: narrow(g), borders: false })),
  );
  for (const { g } of grids) for (const w of g.words) taken.add(w);

  let placed = placerTextes(page, taken, margin, raster, couleurs, t);
  for (const { g, borders } of grids)
    inserer(placed, {
      x0: g.xs[0]!,
      x1: g.xs.at(-1)!,
      y0: g.y0,
      y1: g.y1,
      item: tableOf(g, borders, body, margin.left, couleurs.shade, t),
    });
  placerImages(placed, page, margin);
  placed = joinLabels(placed, margin.left);
  for (const f of page.panels ?? []) placed = encadrer(placed, f, page, margin, most);
  placed = sideBySide(placed, margin.left, page.w - margin.right, most);
  espacer(placed, margin.top);
  const dark = !raster?.paper || brightness(parseInt(raster.paper, 16)) > 128;
  return placed.map((p) => readable(p.item, null, dark ? "000000" : "ffffff"));
}
