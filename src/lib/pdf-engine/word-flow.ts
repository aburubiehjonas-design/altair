/**
 * AltairPDF, « PDF en Word » : ce qui passe d'une page à l'autre (chantier 20, tour 43). Règles pures.
 *
 * Un PDF n'a que des pages. Un document Word a un en-tête et un pied répétés tout seuls, des numéros de page qui se
 * recalculent, des phrases et des tableaux qui continuent. Sans cela, ajouter une ligne décalait le pied de page au milieu
 * du texte et laissait une page presque vide.
 */
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { PAGE_MARK, PAGES_MARK, type Item, type Para, type Table } from "./docx";
import type { PlacedWord } from "./rows";
import { ruledTables, type Rules } from "./ruled";
import { joinLines, looseTables, startsList, type PlacedImage, type WordPage } from "./word-layout";

/** Une ligne de mots, ou une image. */
type Piece = { x0: number; x1: number; y0: number; y1: number; words: PlacedWord[]; image?: PlacedImage };
type Edge = "top" | "bottom";
/** En-tête ou pied commun : la page qui le montre, réduite à lui, et ce que chaque page en porte. */
type Band = {
  page: WordPage;
  /** Page (rang dans la suite) d'où viennent les mots. */
  from: number;
  y0: number;
  y1: number;
  /** Numéro imprimé moins rang de la page, null sans numéro. */
  shift: number | null;
};

/** Part de la page, et lignes ou images, au-delà desquelles ce n'est plus un en-tête ni un pied. */
const EDGE_SHARE = 0.2;
const MOST_PIECES = 12;

function piecesOf(page: WordPage): Piece[] {
  const rows: Piece[] = [];
  for (const w of page.blocks.flat(2).sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const last = rows.at(-1);
    const y = (w.y0 + w.y1) / 2;
    if (last && y > last.y0 && y < last.y1 && w.y0 < (last.y0 + last.y1) / 2) {
      last.words.push(w);
      last.x0 = Math.min(last.x0, w.x0);
      last.x1 = Math.max(last.x1, w.x1);
      last.y0 = Math.min(last.y0, w.y0);
      last.y1 = Math.max(last.y1, w.y1);
    } else rows.push({ x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1, words: [w] });
  }
  for (const r of rows) r.words.sort((a, b) => a.x0 - b.x0);
  const images = page.images.map((m) => ({ x0: m.x, x1: m.x + m.w, y0: m.y, y1: m.y + m.h, words: [], image: m }));
  return [...rows, ...images];
}

/** Travail d'une pause à l'autre, en signes lus : un mot en vaut une centaine, rangement compris. */
const costOf = (pieces: Piece[]) => pieces.reduce((n, p) => n + 100 * p.words.length, 0);
const shape = (p: Piece) => p.words.map((w) => w.text.replace(/\d+/g, "#")).join(" ");
const sameBytes = (a: Uint8Array, b: Uint8Array) => a === b || Buffer.compare(a, b) === 0;

/** Même ligne, ou même image, au même endroit d'une autre page. */
function twin(p: Piece, others: Piece[]): Piece | undefined {
  return others.find((o) => {
    if (Math.abs(o.y0 - p.y0) > 3 || Math.abs(o.y1 - p.y1) > 3 || !o.image !== !p.image) return false;
    // « 9 » puis « 10 » : la ligne garde son bord gauche, son bord droit ou son milieu.
    const [l, r] = [Math.abs(o.x0 - p.x0), Math.abs(o.x1 - p.x1)];
    if (Math.min(l, r, Math.abs(o.x0 + o.x1 - p.x0 - p.x1) / 2) > 3) return false;
    return p.image ? sameBytes(p.image.bytes, o.image!.bytes) : shape(p) === shape(o);
  });
}

/**
 * Mots d'une ligne où le numéro de page devient un repère ; null si un nombre change d'une page à l'autre sans être un
 * numéro de page : il serait perdu.
 */
function numbered(rows: Piece[], ranks: number[], total: number): { words: PlacedWord[]; shift: number | null } | null {
  let shift: number | null = null;
  let known = true;
  const words = rows[0]!.words.map((w, j) => {
    const values = rows.map((r) => r.words[j]!.text.match(/\d+/g) ?? []);
    let k = 0;
    const text = w.text.replace(/\d+/g, (own) => {
      const all = values.map((v) => v[k]!);
      k++;
      if (all.every((v) => v === own)) return shift !== null && Number(own) === total ? PAGES_MARK : own;
      const gap = Number(own) - ranks[0]!;
      const follows = all.every((v, i) => String(ranks[i]! + gap) === v);
      if (!follows || (shift !== null && shift !== gap)) known = false;
      shift = gap;
      return PAGE_MARK;
    });
    return text === w.text ? w : { ...w, text };
  });
  return known ? { words, shift } : null;
}

/** En-tête ou pied trouvé. `other` : celui des pages de rang opposé, dans un document relié (pages paires et impaires). */
type Found = Band & { cover: boolean; other?: Band };

/**
 * En-tête (`top`) ou pied (`bottom`) commun aux pages, retiré de chacune ; null s'il n'y en a pas. La première page peut ne
 * pas l'avoir (couverture). `first` : rang de la première page dans le document, `total` : son nombre de pages. Par
 * morceaux : comparer mille pages prend plusieurs secondes.
 */
export function* takeBand(
  pages: WordPage[],
  rulesAt: (i: number) => Rules | undefined,
  edge: Edge,
  first: number,
  total: number,
): Morceaux<Found | null> {
  const tired = compteur();
  const all: Piece[][] = [];
  for (const page of pages) {
    const pieces = piecesOf(page);
    all.push(pieces);
    if (tired(costOf(pieces))) yield;
  }
  /** Bande commune aux pages `start`, `start + step`… */
  const find = function* (start: number, step: number) {
    const each = <T>(list: T[]) => list.filter((_, i) => i >= start && (i - start) % step === 0);
    const used = each(pages);
    if (used.length < 2) return null;
    const band = yield* bandOf(used, each(all), rulesAt(start), edge, first + start, total, step);
    return band && { ...band, from: start, step };
  };
  type Side = NonNullable<ReturnType<typeof find> extends Generator<unknown, infer R> ? R : never>;
  const take = function* (band: Side): Morceaux<Band> {
    for (const [n, pieces] of band.taken.entries()) {
      const i = band.from + n * band.step;
      if (tired(costOf(all[i]!))) yield;
      const page = pages[i]!;
      const words = new Set(pieces.flatMap((p) => p.words));
      const images = new Set(pieces.map((p) => p.image));
      page.images = page.images.filter((m) => !images.has(m));
      page.blocks = page.blocks
        .map((b) => b.map((l) => l.filter((w) => !words.has(w))).filter((l) => l.length))
        .filter((b) => b.length);
      page.panels = page.panels?.filter((f) => (edge === "top" ? f.y0 >= band.y1 : f.y1 <= band.y0));
    }
    return { page: band.page, from: band.from, y0: band.y0, y1: band.y1, shift: band.shift };
  };
  const starts = pages.length > 2 ? [0, 1] : [0];
  for (const start of starts) {
    const band = yield* find(start, 1);
    if (band) return { ...(yield* take(band)), cover: start > 0 };
  }
  // Document relié : le numéro est au bord extérieur, à gauche d'une page et à droite de la suivante.
  for (const start of starts) {
    if (pages.length - start < 4) break;
    const [one, two] = [yield* find(start, 2), yield* find(start + 1, 2)];
    if (!one || !two || one.shift !== two.shift) continue;
    return { ...(yield* take(one)), cover: start > 0, other: yield* take(two) };
  }
  return null;
}

/**
 * Bas d'un document d'une seule page (adresse, SIRET, logo), écrit à part tout en bas : c'est son pied, retiré de la page.
 * Posé dans le texte, il était le premier à passer sur une page de plus.
 */
export function loneFoot(page: WordPage): Found | null {
  const pieces = piecesOf(page).sort((a, b) => b.y1 - a.y1);
  // Du bas vers le haut, jusqu'au dernier vrai blanc : ce qui touche le texte ou le tableau d'au-dessus y reste.
  let [count, top, y0] = [0, Infinity, Infinity];
  for (const [i, p] of pieces.entries()) {
    if (top - p.y1 >= 6) [count, y0] = [i, top];
    top = Math.min(top, p.y0);
    if (top < 0.88 * page.h || i > MOST_PIECES) break;
  }
  const foot = pieces.slice(0, count);
  if (!count || page.panels?.some((f) => f.y1 > y0 - 2)) return null;
  const words = new Set(foot.flatMap((p) => p.words));
  const images = new Set(foot.map((p) => p.image));
  const only = (own: boolean) =>
    page.blocks
      .map((b) => b.map((l) => l.filter((w) => words.has(w) === own)).filter((l) => l.length))
      .filter((b) => b.length);
  const band = { ...page, blocks: only(true), images: page.images.filter((m) => images.has(m)), panels: [] };
  page.blocks = only(false);
  page.images = page.images.filter((m) => !images.has(m));
  return { page: band, from: 0, y0, y1: Math.max(...foot.map((p) => p.y1)), shift: null, cover: false };
}

function* bandOf(
  pages: WordPage[],
  all: Piece[][],
  rules: Rules | undefined,
  edge: Edge,
  first: number,
  total: number,
  step: number,
): Morceaux<(Omit<Band, "from"> & { taken: Piece[][] }) | null> {
  const tired = compteur();
  const page = pages[0]!;
  const order = [...all[0]!].sort((a, b) => (edge === "top" ? a.y0 - b.y0 : b.y1 - a.y1));
  const ranks = pages.map((_, i) => first + i * step);
  const usual = middling(page.blocks.flat(2).map((w) => w.y1 - w.y0));
  const reach = (p: Piece) => (edge === "top" ? p.y1 : page.h - p.y0);
  let shift: number | null = null;
  let chain: { rows: Piece[]; words: PlacedWord[] }[] = [];
  for (const p of order) {
    const rows = [p];
    for (const others of all.slice(1)) {
      if (tired(costOf([p]) + 1000 * others.length)) yield;
      const same = twin(p, others);
      if (!same) break;
      rows.push(same);
    }
    if (rows.length < all.length) break;
    const read = numbered(rows, ranks, total);
    // « Fiche 1 », « Fiche 2 » en gros : le titre de la page, pas un numéro de page.
    if (read && read.shift !== null && p.y1 - p.y0 > 1.25 * usual) break;
    if (!read || (shift !== null && read.shift !== null && read.shift !== shift)) break;
    shift ??= read.shift;
    // Pages identiques de haut en bas (un même formulaire en plusieurs exemplaires) : ce n'est pas un en-tête.
    if (chain.length === MOST_PIECES || reach(p) > EDGE_SHARE * page.h) return null;
    chain.push({ rows, words: read.words });
  }
  if (!chain.length || chain.length === order.length) return null;
  // Première ligne d'un tableau répétée en haut de chaque page : elle reste avec son tableau.
  const words = page.blocks.flat(2);
  const held = new Set(chain.flatMap((c) => c.rows[0]!.words));
  for (const g of [...(rules ? ruledTables(words, rules) : []), ...looseTables(words, page.w)]) {
    const inside = [...g.words];
    if (inside.every((w) => held.has(w)) || !inside.some((w) => held.has(w))) continue;
    const cut = chain.findIndex((c) => c.rows[0]!.words.some((w) => g.words.has(w)));
    chain = chain.slice(0, cut);
  }
  // Une image de l'en-tête descend parfois plus bas que le début du texte : elle reste alors dans la page.
  const own = new Set(chain.map((c) => c.rows[0]!));
  const rest = order.filter((p) => !own.has(p));
  const limit = edge === "top" ? Math.min(...rest.map((p) => p.y0)) : Math.max(...rest.map((p) => p.y1));
  if (chain.some((c) => (edge === "top" ? c.rows[0]!.y1 > limit + 2 : c.rows[0]!.y0 < limit - 2))) return null;
  if (!chain.length) return null;
  const swap = new Map(chain.flatMap((c) => c.rows[0]!.words.map((w, i) => [w, c.words[i]!] as const)));
  const [y0, y1] = [Math.min(...chain.map((c) => c.rows[0]!.y0)), Math.max(...chain.map((c) => c.rows[0]!.y1))];
  return {
    page: {
      ...page,
      blocks: page.blocks
        .map((b) => b.map((l) => l.flatMap((w) => swap.get(w) ?? [])).filter((l) => l.length))
        .filter((b) => b.length),
      images: chain.flatMap((c) => c.rows[0]!.image ?? []),
      panels: page.panels?.filter((f) => (edge === "top" ? f.y1 <= limit : f.y0 >= limit)),
    },
    y0,
    y1,
    shift: [...swap.values()].some((w) => w.text.includes(PAGE_MARK)) ? shift : null,
    taken: pages.map((_, i) => chain.map((c) => c.rows[i]!)),
  };
}

const textOf = (p: Para) => p.runs.map((r) => r.text).join("");
/** Début ou fin d'un paragraphe : assez pour juger s'il continue, sans relire tout ce qui est déjà réuni. */
const SAMPLE = 80;
function headOf(p: Para): string {
  let text = "";
  for (let i = 0; i < p.runs.length && text.length < SAMPLE; i++) text += p.runs[i]!.text.slice(0, SAMPLE);
  return text;
}
function tailOf(p: Para): string {
  let text = "";
  for (let i = p.runs.length - 1; i >= 0 && text.length < SAMPLE; i--) text = p.runs[i]!.text.slice(-SAMPLE) + text;
  return text;
}
/** Ajoute à la suite, sans recopier ce qui y est. */
function append<T>(list: T[], more: T[], from = 0) {
  for (let i = from; i < more.length; i++) list.push(more[i]!);
}
const middling = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** La phrase commencée en bas de page se termine en haut de la suivante. `a`, déjà réuni (`own`), est complété sur place. */
function joinedPara(a: Para, b: Para, own: boolean): Para | null {
  const [before, after] = [tailOf(a), headOf(b)];
  const [last, next] = [a.runs.at(-1), b.runs[0]];
  if (!last || !next || a.title || b.title || a.shade !== b.shade || Math.abs(last.size - next.size) > 0.6) return null;
  const free = [a.align, b.align].some((x) => x === "center" || x === "right");
  if (free || before.length < 40 || /[.!?:;…]["»”)]?$/.test(before)) return null;
  if (!/^[\p{Ll}(«]/u.test(after) || startsList(after)) return null;
  const j = joinLines(last.text, next.text);
  const one = own ? a : { ...a, runs: [...a.runs] };
  one.runs[one.runs.length - 1] = { ...last, text: j.before + j.glue };
  append(one.runs, b.runs);
  if (b.align === "both") one.align = "both";
  return one;
}

const rowText = (t: Table, r: number) =>
  t.rows[r]?.cells.map((c) => c.content.map((x) => (x.kind === "para" ? textOf(x) : x.kind)).join("\n")).join("\t");

/** Le tableau continue : mêmes colonnes. Ses titres, répétés en haut de la page suivante, le sont ensuite par Word. */
function joinedTable(a: Table, b: Table, own: boolean): Table | null {
  if (!a.borders || !b.borders || a.cols.length !== b.cols.length || Math.abs(a.left - b.left) > 2) return null;
  if (a.cols.some((w, i) => Math.abs(w - b.cols[i]!) > 2)) return null;
  let head = 0;
  while (head < 3 && head < b.rows.length - 1 && rowText(a, head)?.trim() && rowText(a, head) === rowText(b, head))
    head++;
  // Les lignes d'après sont pareilles aussi : le même tableau en plusieurs exemplaires, pas une suite. Aucun n'est retiré.
  if (head && rowText(a, head) === rowText(b, head)) return null;
  if (a.head !== undefined && head && head !== a.head) return null;
  const one = own ? a : { ...a, rows: [...a.rows] };
  one.head = head || a.head;
  append(one.rows, b.rows, head);
  return one;
}

/** Colonnes côte à côte : leur grande ligne se coupe, elle n'a pas à tenir entière. */
const heightOf = (it: Item) =>
  it.kind === "para"
    ? it.line
    : it.kind === "image"
      ? it.h
      : Math.min(it.rows[0]?.height ?? 0, it.borders || it.rows.length > 1 ? Infinity : 24);

/**
 * Pages à la suite réunies quand la coupure venait seulement de la fin du papier : phrase ou tableau qui continue, ou suite
 * qui n'aurait pas tenu en bas. Les autres gardent leur saut de page. `ends` : bas du contenu de chaque page.
 */
export function flowPages(pages: Item[][], ends: number[], h: number): { pages: Item[][]; joined: number } {
  const bottom = Math.max(0, ...ends);
  // Document court ou aéré : rien ne dit où s'arrêtait vraiment la page.
  if (pages.length < 2 || bottom < 0.8 * h) return { pages, joined: 0 };
  const gaps = (title: boolean) =>
    middling(
      pages.flatMap((p) => p.slice(1).flatMap((x) => (x.kind === "para" && !x.title === !title ? [x.before] : []))),
    );
  const usual = { text: gaps(false), title: gaps(true) };
  const out: Item[][] = [[...pages[0]!]];
  /** Paragraphes et tableaux déjà réunis : ils nous appartiennent, la suite s'y ajoute. */
  const grown = new Set<Item>();
  let joined = 0;
  for (let i = 1; i < pages.length; i++) {
    const [here, next] = [out.at(-1)!, pages[i]!];
    const [a, b] = [here.at(-1), next[0]];
    const room = bottom - ends[i - 1]!;
    if (!a || !b) {
      out.push([...next]);
      continue;
    }
    const one =
      room > 60
        ? null
        : a.kind === "para" && b.kind === "para"
          ? joinedPara(a, b, grown.has(a))
          : a.kind === "table" && b.kind === "table"
            ? joinedTable(a, b, grown.has(a))
            : null;
    if (one) {
      grown.add(one);
      here[here.length - 1] = one;
      append(here, next, 1);
    } else if (b.kind !== "image" && room < heightOf(b) * (b.kind !== "para" ? 1 : b.title ? 2.5 : 2)) {
      const before = b.kind === "para" ? Math.max(b.before, b.title ? usual.title : usual.text) : b.before;
      here.push({ ...b, before });
      append(here, next, 1);
    } else {
      out.push([...next]);
      continue;
    }
    joined++;
  }
  return { pages: out, joined };
}

/**
 * Garde `wanted` points libres en bas d'une page où il n'en reste que `room` : les espaces entre éléments, tous un peu
 * réduits, absorbent les traits d'un tableau ou une ligne de plus. Sans cela, le pied passait seul sur une page de plus.
 */
export function spareRoom(items: Item[], room: number, wanted: number) {
  let need = wanted - Math.max(0, room);
  if (need <= 0) return;
  // Colonnes côte à côte : chacune se resserre pour son compte.
  const beside = items.flatMap((x) =>
    x.kind === "table" && !x.borders && x.rows.length === 1 && x.rows[0]!.height > 60 ? [x.rows[0]!] : [],
  );
  const inner = items.slice(1);
  const total = inner.reduce((n, x) => n + x.before, 0);
  const tall = beside.reduce((n, r) => n + r.height, 0);
  const own = (need * tall) / (tall + total || 1);
  for (const r of beside) {
    const cut = Math.min(0.15 * r.height, (own * r.height) / tall);
    for (const c of r.cells) spareRoom(c.content, 0, cut);
    r.height -= cut;
  }
  need -= own;
  const share = total ? 1 - Math.min(0.5, need / total) : 1;
  for (const x of inner) x.before *= share;
}
