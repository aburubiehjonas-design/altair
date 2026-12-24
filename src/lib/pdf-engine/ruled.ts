/**
 * AltairPDF, « PDF en Excel » : tableaux dont les traits sont dessinés (chantier 20, tour 9). Règles pures.
 *
 * Les couloirs vides ne suffisent pas quand les cases sont serrées : « 98037604000012 » et « 100,00 » se touchent presque et
 * se retrouvaient dans la même case, alors qu'un trait les sépare à l'œil. Les traits sont lus sur la page rendue en
 * image : un tableau tracé, colorié ou scanné se lit ainsi de la même façon.
 */
import type { Raster } from "./page-raster";
import { numeric, toRows, type PlacedWord } from "./tables";

/** Trait droit : `at` sa position, de `from` à `to` le long de l'autre axe. */
export type Rule = { at: number; from: number; to: number };
export type Rules = { across: Rule[]; down: Rule[] };

/** Résolution de la page rendue pour y chercher les traits. */
export const RULES_DPI = 100;
const CONTRAST = 16;
/** Écart, en points de l'image, en dessous duquel deux morceaux sont le même trait. */
const NEAR = 3;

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
  const extend = (r: Rule): Rule => {
    let sum = 0;
    for (let i = r.from; i <= r.to; i++) sum += dark(i, r.at);
    const most = sum / (r.to - r.from + 1) + CONTRAST;
    let { from, to } = r;
    while (from > 0 && dark(from - 1, r.at) <= most) from--;
    while (to < long - 1 && dark(to + 1, r.at) <= most) to++;
    return { at: r.at, from, to };
  };
  const found: Rule[] = [];
  for (let j = 1; j < wide - 1; j++) {
    let from = -1;
    let last = -1;
    for (let i = 0, k = j * long; i <= long; i++, k++) {
      if (i < long && (lit[k] || lit[k - long] || lit[k + long])) {
        if (from < 0) from = i;
        last = i;
      } else if (from >= 0 && (i - last > 2 || i === long)) {
        if (last - from >= shortest) join(found, extend({ at: j, from, to: last }));
        from = -1;
      }
    }
  }
  return found.map((r) => ({ at: r.at / wide, from: r.from / long, to: r.to / long }));
}

/** Ajoute un morceau de trait ; un trait épais, doublé ou à peine penché reste un seul trait. */
function join(rules: Rule[], r: Rule) {
  const same = rules.find((k) => Math.abs(k.at - r.at) <= NEAR && k.from <= r.to + NEAR && r.from <= k.to + NEAR);
  if (!same) return void rules.push(r);
  same.at = (same.at + r.at) / 2;
  same.from = Math.min(same.from, r.from);
  same.to = Math.max(same.to, r.to);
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

export type RuledTable = { y0: number; y1: number; rows: string[][]; words: Set<PlacedWord> };

/** Les tableaux tracés d'une page. `rules` est dans la même unité que les mots. */
export function ruledTables(words: PlacedWord[], rules: Rules): RuledTable[] {
  if (!words.length) return [];
  const tall = words.map((w) => w.y1 - w.y0).sort((a, b) => a - b)[Math.floor(words.length / 2)]!;
  const near = tall * 0.25;
  const taken = new Set<PlacedWord>();
  const tables: RuledTable[] = [];
  for (const g of crossings(rules, near)) {
    const ends = (list: Rule[]) => [Math.min(...list.map((r) => r.from)), Math.max(...list.map((r) => r.to))];
    // Un tableau ouvert sur les côtés s'arrête au bout de ses traits.
    const xs = cluster([...g.down.map((r) => r.at), ...ends(g.across)], near);
    const ys = cluster([...g.across.map((r) => r.at), ...ends(g.down)], near);
    const [cols, rows] = [xs.length - 1, ys.length - 1];
    if (cols < 2 || rows < 1) continue;
    const inside = words.filter((w) => {
      const m = middle(w);
      return !taken.has(w) && m.x > xs[0]! && m.x < xs[cols]! && m.y > ys[0]! && m.y < ys[rows]!;
    });
    const table = fill(inside, g, xs, ys, near);
    if (!table) continue;
    for (const w of inside) taken.add(w);
    tables.push({ y0: ys[0]!, y1: ys[rows]!, rows: table, words: new Set(inside) });
  }
  return tables.sort((a, b) => a.y0 - b.y0);
}

/** Cases d'un tableau, cases fusionnées comprises ; null si ce n'en est pas un (cadre de mise en page, graphique). */
function fill(words: PlacedWord[], g: Rules, xs: number[], ys: number[], near: number): string[][] | null {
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
  for (const w of words) {
    const m = middle(w);
    const c = xs.findIndex((x, i) => m.x >= x && m.x < (xs[i + 1] ?? Infinity));
    const r = ys.findIndex((y, i) => m.y >= y && m.y < (ys[i + 1] ?? Infinity));
    const i = top(r * cols + c);
    cells.set(i, [...(cells.get(i) ?? []), w]);
  }
  if (new Set([...cells.keys()].map((i) => i % cols)).size < 2) return null;
  const lines = new Map([...cells].map(([i, list]) => [i, toRows(list)]));
  // Une case qui contient elle-même des colonnes alignées : le cadre entoure une mise en page, pas un tableau.
  for (const list of lines.values()) if (list.filter((l) => l.cells.length > 1).length > 1) return null;
  const text = (l: ReturnType<typeof toRows>[number]) => l.cells.map((c) => c.text).join(" ");
  const out: string[][] = [];
  for (let r = 0; r < rows; r++) {
    const band = [...lines].filter(([i]) => Math.floor(i / cols) === r);
    // Plusieurs lignes d'articles entre deux traits : au moins deux colonnes empilées, dont une de nombres.
    const stacked = band.filter(([, l]) => l.length > 1);
    if (stacked.length > 1 && stacked.some(([, l]) => l.filter((x) => numeric(text(x))).length > 1)) {
      const all = band.flatMap(([i, l]) => l.map((x) => ({ c: i % cols, y: (x.y0 + x.y1) / 2, text: text(x) })));
      let at = -Infinity;
      for (const x of all.sort((a, b) => a.y - b.y)) {
        if (x.y - at > 2 * near) {
          out.push(Array.from({ length: cols }, () => ""));
          at = x.y;
        }
        const line = out.at(-1)!;
        line[x.c] = line[x.c] ? `${line[x.c]} ${x.text}` : x.text;
      }
      continue;
    }
    const line = Array.from({ length: cols }, () => "");
    for (const [i, l] of band) line[i % cols] = l.map(text).join(" ");
    if (line.some(Boolean)) out.push(line);
  }
  return out;
}
