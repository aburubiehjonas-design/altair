/**
 * AltairPDF, « PDF en Excel » : tableaux dont les traits sont dessinés (chantier 20, tour 9). Règles pures.
 *
 * Les couloirs vides ne suffisent pas quand les cases sont serrées : « 98037604000012 » et « 100,00 » se touchent presque et
 * se retrouvaient dans la même case, alors qu'un trait les sépare à l'œil. Les traits sont lus sur la page rendue en
 * image : un tableau tracé, colorié ou scanné se lit ainsi de la même façon.
 */
import { pushTo } from "@/lib/cache/memo";
import type { Raster } from "./page-raster";
import {
  dated,
  numeric,
  toRows,
  unglued,
  type Grid,
  type GridCell,
  type GridRow,
  type PlacedWord,
  type Row,
} from "./rows";

/** Trait droit : `at` sa position, de `from` à `to` le long de l'autre axe. */
export type Rule = { at: number; from: number; to: number };
export type Rules = {
  across: Rule[];
  down: Rule[];
  /** Bas ou haut d'un aplat de couleur, sans trait : sépare deux lignes d'un tableau déjà tracé, n'en fait jamais un. */
  edges?: Rule[];
};

/** Résolution de la page rendue pour y chercher les traits. */
export const RULES_DPI = 100;
const CONTRAST = 16;
/** Au-dessus, le gris d'un bout de lettre se confond avec le papier : un morceau court n'est pas prolongé. */
const FAINT = 170;
/** Écart, en points de l'image, en dessous duquel deux morceaux sont le même trait. */
const NEAR = 3;
/** Traits au plus par sens : un tableau de plusieurs centaines de lignes en a moins, une trame de tirets bien davantage. */
const MOST_RULES = 1500;
/** Cases d'un tableau tracé au plus : un papier millimétré en compte davantage, ses mots se lisent sans lui (C13-183). */
const MOST_CELLS = 60_000;
/** Morceaux de bords au plus : au-delà, c'est une trame, chaque morceau étant comparé aux précédents. */
const MOST_PIECES = 20_000;
/** Une affiche A0 à `RULES_DPI`. */
const MOST_PIXELS = 16_000_000;
/** Page trop grande pour y chercher traits et dessins point par point : son texte se lit quand même. */
export const tooVast = (page: { width: number; height: number }) => page.width * page.height > MOST_PIXELS;

/**
 * Traits d'une page rendue à `RULES_DPI`, en fractions de sa largeur et de sa hauteur. Un trait est plus sombre que ce
 * qui l'entoure des deux côtés, sur au moins `shortest` (en points de l'image) : plus long que le jambage d'une lettre.
 */
export function findRules({ width: w, height: h, per, data }: Raster, shortest: number): Rules {
  const gray = new Uint8Array(w * h);
  const turned = new Uint8Array(w * h);
  for (let y = 0, i = per === 3 ? 1 : 0, k = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += per, k++) turned[x * h + y] = gray[k] = data[i]!;
  return { across: alongRows(gray, w, h, shortest), down: alongRows(turned, h, w, shortest) };
}

/** Traits qui suivent les lignes de l'image `px`, longues de `long`, au nombre de `wide`. */
function alongRows(px: Uint8Array, long: number, wide: number, shortest: number): Rule[] {
  const lit = new Uint8Array(long * wide);
  const [skip, end] = [NEAR * long, (wide - NEAR) * long];
  for (let k = skip; k < end; k++) {
    const v = px[k]! + CONTRAST;
    if (v < px[k - skip]! && v < px[k + skip]!) lit[k] = 1;
  }
  // Une lettre collée au trait en cache le contraste : le morceau trouvé est prolongé tant que le trait reste aussi sombre.
  const dark = (i: number, j: number) => {
    const k = j * long + i;
    return Math.min(px[k - long]!, px[k]!, px[k + long]!);
  };
  const shade = (from: number, to: number, j: number) => {
    let sum = 0;
    for (let i = from; i <= to; i++) sum += dark(i, j);
    return sum / (to - from + 1);
  };
  const extend = (r: Rule): Rule => {
    const most = shade(r.from, r.to, r.at) + CONTRAST;
    let { from, to } = r;
    while (from > 0 && dark(from - 1, r.at) <= most) from--;
    while (to < long - 1 && dark(to + 1, r.at) <= most) to++;
    return { at: r.at, from, to };
  };
  const found: Rule[] = [];
  const known = (at: number, i: number) => found.some((r) => Math.abs(r.at - at) <= 1 && r.from <= i && r.to >= i);
  for (let j = 1; j < wide - 1; j++) {
    let from = -1;
    let last = -1;
    for (let i = 0, k = j * long; i <= long; i++, k++) {
      if (i < long && (lit[k] || lit[k - long] || lit[k + long])) {
        if (from < 0) from = i;
        last = i;
      } else if (from >= 0 && (i - last > 2 || i === long)) {
        if (last - from >= shortest) join(found, extend({ at: j, from, to: last }));
        else if (last > from && !known(j, from) && shade(from, last, j) < FAINT) {
          // Un texte collé au trait sur toutes les lignes ne laisse que des morceaux trop courts : gardés si le trait se
          // poursuit au-delà de plusieurs lignes. Le bord d'un aplat, lui, n'a presque aucun point contrasté.
          const r = extend({ at: j, from, to: last });
          let seen = 0;
          for (let n = r.from; n <= r.to; n++) if (lit[j * long + n]) seen++;
          if (r.to - r.from >= 4 * shortest && seen > 0.2 * (r.to - r.from)) join(found, r);
        }
        from = -1;
      }
    }
  }
  return found.map((r) => ({ at: r.at / wide, from: r.from / long, to: r.to / long }));
}

/** Bords droits des aplats de couleur, de gauche à droite, d'une page en gris : deux teintes unies de part et d'autre. */
function findEdges({ width: w, height: h, per, data }: Raster, shortest: number): Rule[] {
  const at = (x: number, y: number) => data[(y * w + x) * per + (per === 3 ? 1 : 0)]!;
  const flat = (a: number, b: number) => Math.abs(a - b) <= 4;
  const found: Rule[] = [];
  let pieces = 0;
  for (let y = 4; y < h - 4 && pieces < MOST_PIECES; y++) {
    let [from, last, side] = [-1, -1, 0];
    for (let x = 0; x <= w; x++) {
      const [a, b] = x < w ? [at(x, y - 2), at(x, y + 1)] : [0, 0];
      const step = Math.abs(a - b) >= CONTRAST && flat(a, at(x, y - 4)) && flat(b, at(x, y + 3)) ? Math.sign(a - b) : 0;
      if (step && (from < 0 || step === side)) {
        if (from < 0) [from, side] = [x, step];
        last = x;
      } else if (from >= 0 && (step || x - last > 2 * NEAR || x === w)) {
        if (last - from >= shortest && ++pieces) join(found, { at: y, from, to: last });
        [from, last, side] = step ? [x, x, step] : [-1, -1, 0];
      }
    }
  }
  return found.map((r) => ({ at: r.at / h, from: r.from / w, to: r.to / w }));
}

/** Ajoute un morceau de trait ; un trait épais, doublé ou à peine penché reste un seul trait. */
function join(rules: Rule[], r: Rule) {
  // Chaque morceau est comparé aux précédents : au-delà du plafond, la page n'est pas un tableau et sera laissée.
  if (rules.length > MOST_RULES) return;
  const same = rules.find((k) => Math.abs(k.at - r.at) <= NEAR && k.from <= r.to + NEAR && r.from <= k.to + NEAR);
  if (!same) return void rules.push(r);
  // Des hauts de lettres serrés contre le trait ne le déplacent pas : il finissait au milieu du texte, et disparaissait.
  const [long, piece] = [same.to - same.from, r.to - r.from];
  if (piece > 4 * long) same.at = r.at;
  else if (long <= 4 * piece || r.from < same.from || r.to > same.to) same.at = (same.at + r.at) / 2;
  same.from = Math.min(same.from, r.from);
  same.to = Math.max(same.to, r.to);
}

/**
 * Traits de la page dans l'unité de ses mots, pour une page large de `width` et haute de `height`. Aucun pour une page
 * immense ou couverte de tirets : elle occuperait le serveur plusieurs minutes.
 */
export function pageRules(words: PlacedWord[], page: Raster, width: number, height: number): Rules | undefined {
  if (!words.length || tooVast(page)) return undefined;
  const tall = words.map((w) => w.y1 - w.y0).sort((a, b) => a - b)[Math.floor(words.length / 2)]!;
  const shortest = Math.max(8, (tall / height) * page.height);
  const { across, down } = findRules(page, shortest);
  if (Math.max(across.length, down.length) > MOST_RULES) return undefined;
  const edges = across.length && down.length ? findEdges(page, 2 * shortest) : [];
  const fit = (r: Rule, thick: number, long: number) => ({ at: r.at * thick, from: r.from * long, to: r.to * long });
  return {
    across: across.map((r) => fit(r, height, width)),
    down: down.map((r) => fit(r, width, height)),
    edges: edges.length > MOST_RULES ? [] : edges.map((r) => fit(r, height, width)),
  };
}

const middle = (w: PlacedWord) => ({ x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 });

/** Positions rapprochées ramenées à une seule. */
function cluster(values: number[], near: number): number[] {
  const out: number[][] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    const group = out.at(-1);
    if (group && v - group.at(-1)! <= near) group.push(v);
    else out.push([v]);
  }
  return out.map((g) => g.reduce((s, v) => s + v, 0) / g.length);
}

/** Traits qui se croisent, réunis : un groupe par tableau. */
function crossings({ across, down }: Rules, near: number): Rules[] {
  const groups: Rules[] = [];
  for (const d of down) {
    const touches = (a: Rule) =>
      d.at >= a.from - near && d.at <= a.to + near && a.at >= d.from - near && a.at <= d.to + near;
    const met = groups.filter((g) => g.across.some(touches));
    const fresh = across.filter((a) => touches(a) && !groups.some((g) => g.across.includes(a)));
    if (!met.length && !fresh.length) continue;
    const merged = { across: [...met.flatMap((g) => g.across), ...fresh], down: [...met.flatMap((g) => g.down), d] };
    groups.splice(0, groups.length, ...groups.filter((g) => !met.includes(g)), merged);
  }
  return groups;
}

/** Les tableaux tracés d'une page. `rules` est dans la même unité que les mots. */
export function ruledTables(words: PlacedWord[], rules: Rules): Grid[] {
  if (!words.length) return [];
  const tall = words.map((w) => w.y1 - w.y0).sort((a, b) => a - b)[Math.floor(words.length / 2)]!;
  const near = tall * 0.25;
  const taken = new Set<PlacedWord>();
  const tables: Grid[] = [];
  // Un lien souligné, ou des barres de lettres alignées, ne sont pas des traits du tableau : ils passent dans le mot.
  const underlines = (r: Rule) =>
    words
      .filter((w) => r.at > w.y0 + 0.15 * (w.y1 - w.y0) && r.at < w.y1 && w.x1 > r.from && w.x0 < r.to)
      .reduce((s, w) => s + Math.min(w.x1, r.to) - Math.max(w.x0, r.from), 0) >
    0.7 * (r.to - r.from);
  // Dans des lignes serrées, les jambages de deux mots l'un sous l'autre (« pièce », « kg ») se touchent à travers le trait.
  const stems = (r: Rule) =>
    words
      .filter((w) => r.at > w.x0 + 0.15 * (w.y1 - w.y0) && r.at < w.x1 && w.y1 > r.from && w.y0 < r.to)
      .reduce((s, w) => s + Math.min(w.y1, r.to) - Math.max(w.y0, r.from), 0) >
    // Une parenthèse dépasse la hauteur de son mot : à peine plus haut que lui, le trait est une lettre.
    (r.to - r.from < 1.3 * tall ? 0.5 : 0.7) * (r.to - r.from);
  // Hauts de chiffres serrés (« 577 ») : un morceau qui longe le haut des mots et s'arrête dans l'un d'eux, loin d'un trait
  // vertical. Le bord d'une case, lui, va jusqu'au trait ou dépasse le texte.
  const tops = (r: Rule) => {
    const under = words.filter((w) => {
      const h = w.y1 - w.y0;
      return r.at > w.y0 - 0.05 * h && r.at <= w.y0 + 0.15 * h && w.x1 > r.from && w.x0 < r.to;
    });
    const covered = under.reduce((s, w) => s + Math.min(w.x1, r.to) - Math.max(w.x0, r.from), 0);
    const loose = (x: number) =>
      under.some((w) => x > w.x0 - 0.05 * tall && x < w.x1 + 0.05 * tall) &&
      !rules.down.some((d) => Math.abs(d.at - x) < 0.1 * tall);
    return covered > 0.7 * (r.to - r.from) && (loose(r.from) || loose(r.to));
  };
  const kept = {
    across: rules.across.filter((r) => !underlines(r) && !tops(r)),
    down: rules.down.filter((r) => !stems(r)),
  };
  /** Lignes d'un tableau tracé que seule leur couleur sépare : titres sur fond foncé, lignes une sur deux teintées. */
  const coloured = (g: Rules): Rule[] => {
    const [left, right] = [Math.min(...g.down.map((r) => r.at)), Math.max(...g.down.map((r) => r.at))];
    const [y0, y1] = [Math.min(...g.down.map((r) => r.from)), Math.max(...g.down.map((r) => r.to))];
    const onLine = (x: number) => g.down.some((r) => Math.abs(r.at - x) <= 2 * near);
    return (rules.edges ?? []).filter((e) => {
      if (e.at < y0 + tall || e.at > y1 - tall || e.to < left || e.from > right) return false;
      if (!(onLine(e.from) || e.from < left) || !(onLine(e.to) || e.to > right)) return false;
      if (g.across.some((r) => Math.abs(r.at - e.at) <= 2 * near && r.from < e.to && r.to > e.from)) return false;
      const h = 0.25 * tall;
      return !words.some((w) => e.at > w.y0 + h && e.at < w.y1 - h && w.x1 > e.from && w.x0 < e.to);
    });
  };
  for (const found of crossings(kept, near)) {
    const g = { ...found, across: [...found.across, ...coloured(found)] };
    // Des colonnes tracées sans aucune ligne qui les relie : les couloirs et le dessin du texte les séparent mieux.
    const span = Math.max(...g.down.map((r) => r.at)) - Math.min(...g.down.map((r) => r.at));
    if (g.across.every((r) => r.to - r.from < 0.6 * span)) continue;
    const ends = (list: Rule[]) => [Math.min(...list.map((r) => r.from)), Math.max(...list.map((r) => r.to))];
    // Un tableau ouvert sur les côtés s'arrête au bout de ses traits.
    const xs = cluster([...g.down.map((r) => r.at), ...ends(g.across)], near);
    const ys = cluster([...g.across.map((r) => r.at), ...ends(g.down)], near);
    // Un trait qui déborde un peu du cadre passe au milieu des mots écrits à côté : ce n'est pas une colonne de plus.
    const cuts = (x: number) => {
      const beside = words.filter((w) => {
        const y = middle(w).y;
        return y > ys[0]! && y < ys.at(-1)! && w.x0 < x && w.x1 > x;
      });
      return beside.length > 1 && beside.filter((w) => x - w.x0 > near && w.x1 - x > near).length > beside.length / 2;
    };
    const framed = (x: number) => g.down.some((r) => Math.abs(r.at - x) <= 2 * near);
    if (xs.length > 2 && !framed(xs[0]!) && cuts(xs[0]!)) xs.shift();
    if (xs.length > 2 && !framed(xs.at(-1)!) && cuts(xs.at(-1)!)) xs.pop();
    const [cols, rows] = [xs.length - 1, ys.length - 1];
    if (cols < 2 || rows < 1 || cols * rows > MOST_CELLS) continue;
    const inside = words.filter((w) => {
      const m = middle(w);
      return !taken.has(w) && m.x > xs[0]! && m.x < xs[cols]! && m.y > ys[0]! && m.y < ys[rows]!;
    });
    const table = fill(inside, g, xs, ys, near);
    if (!table) continue;
    for (const w of inside) taken.add(w);
    tables.push({ xs, y0: ys[0]!, y1: ys[rows]!, rows: table, words: new Set(inside) });
  }
  return tables.sort((a, b) => a.y0 - b.y0);
}

/** Cases d'un tableau, cases fusionnées comprises ; null si ce n'en est pas un (cadre de mise en page, graphique). */
function fill(words: PlacedWord[], g: Rules, xs: number[], ys: number[], near: number): GridRow[] | null {
  const [cols, rows] = [xs.length - 1, ys.length - 1];
  const covers = (list: Rule[], at: number, from: number, to: number) =>
    list
      .filter((r) => Math.abs(r.at - at) <= 2 * near)
      .reduce((s, r) => s + Math.max(0, Math.min(r.to, to) - Math.max(r.from, from)), 0) >
    0.6 * (to - from);
  // Deux cases sans trait entre elles n'en font qu'une, rangée à sa première ligne et à sa première colonne.
  const root = Array.from({ length: cols * rows }, (_, i) => i);
  const top = (i: number): number => (root[i] === i ? i : top(root[i]!));
  const unite = (a: number, b: number) => {
    const [p, q] = [top(a), top(b)];
    root[Math.max(p, q)] = Math.min(p, q);
  };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c + 1 < cols && !covers(g.down, xs[c + 1]!, ys[r]!, ys[r + 1]!)) unite(i, i + 1);
      if (r + 1 < rows && !covers(g.across, ys[r + 1]!, xs[c]!, xs[c + 1]!)) unite(i, i + cols);
    }
  const cells = new Map<number, PlacedWord[]>();
  const caseOf = (w: PlacedWord) => {
    const m = middle(w);
    const c = xs.findIndex((x, i) => m.x >= x && m.x < (xs[i + 1] ?? Infinity));
    const r = ys.findIndex((y, i) => m.y >= y && m.y < (ys[i + 1] ?? Infinity));
    return top(r * cols + c);
  };
  const titles = !words.some((w) => middle(w).y < ys[1]! && /\d/.test(w.text));
  for (const w of words) {
    // « patr.Part » : deux titres collés, de part et d'autre d'un trait du tableau.
    const inside = titles && w.x0 >= xs[0]! && w.x1 <= xs.at(-1)! && middle(w).y < ys[1]!;
    const parts = (inside ? unglued(w) : [w]).map((part) => ({ part, i: caseOf(part) }));
    if (new Set(parts.map((p) => p.i)).size > 1) for (const { part, i } of parts) pushTo(cells, i, part);
    else pushTo(cells, caseOf(w), w);
  }
  if (new Set([...cells.keys()].map((i) => i % cols)).size < 2) return null;
  const lines = new Map([...cells].map(([i, list]) => [i, toRows(list)]));
  // Une case qui contient elle-même des colonnes alignées : le cadre entoure une mise en page, pas un tableau.
  for (const list of lines.values()) if (list.filter((l) => l.cells.length > 1).length > 1) return null;
  const out: GridRow[] = [];
  for (let r = 0; r < rows; r++) {
    const [y0, y1] = [ys[r]!, ys[r + 1]!];
    const band: GridCell[] = [];
    for (let c = 0; c < cols;) {
      const i = r * cols + c;
      let span = 1;
      while (c + span < cols && top(i + span) === top(i)) span++;
      band.push({
        col: c,
        span,
        start: Math.floor(top(i) / cols) === r,
        words: top(i) === i ? (cells.get(i) ?? []) : [],
      });
      c += span;
    }
    out.push(...unstack({ y0, y1, cells: band }, (c) => lines.get(r * cols + c.col) ?? [], near));
  }
  return out;
}

const rowText = (l: Row) => l.cells.map((c) => c.text).join(" ");
const rowWords = (l: Row) => l.cells.flatMap((c) => c.words);

/** Plusieurs lignes d'articles entre deux traits : au moins deux colonnes empilées, dont une de nombres ou de dates. */
function unstack(row: GridRow, linesOf: (c: GridCell) => Row[], near: number): GridRow[] {
  const stacked = row.cells.map(linesOf).filter((l) => l.length > 1);
  if (stacked.length < 2 || !stacked.some((l) => l.filter((x) => numeric(rowText(x)) || dated(rowText(x))).length > 1))
    return [row];
  const starts: number[] = [];
  const all = row.cells.flatMap((c) => linesOf(c).map((l) => ({ c, l, y: (l.y0 + l.y1) / 2, at: 0 })));
  for (const x of all.sort((a, b) => a.y - b.y)) {
    if (!starts.length || x.y - starts.at(-1)! > 2 * near) starts.push(x.y);
    x.at = starts.length - 1;
  }
  return starts.map((_, k) => {
    const own = all.filter((x) => x.at === k);
    return {
      y0: k ? Math.min(...own.map((x) => x.l.y0)) : row.y0,
      y1: k + 1 < starts.length ? Math.min(...all.filter((x) => x.at === k + 1).map((x) => x.l.y0)) : row.y1,
      cells: row.cells.map((c) => ({ ...c, words: own.filter((x) => x.c === c).flatMap((x) => rowWords(x.l)) })),
    };
  });
}

/** Texte de chaque case, une ligne du tableau par ligne ; les lignes vides sont passées. */
export const gridText = (g: Grid): string[][] =>
  g.rows
    .map((r) => {
      const line = Array.from({ length: g.xs.length - 1 }, () => "");
      for (const c of r.cells) line[c.col] = toRows(c.words).map(rowText).join(" ");
      return line;
    })
    .filter((l) => l.some(Boolean));
