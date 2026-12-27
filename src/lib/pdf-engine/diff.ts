/**
 * ALTAÏR PDF : différence ligne à ligne entre deux textes de PDF (comparaison de versions). Règle pure.
 * Plus longue sous-suite commune ; au-delà de 4 000 lignes de chaque côté, les pages sont d'abord mises face à face
 * (une page ajoutée au début ne décale pas les suivantes), puis comparées une à une (mémoire bornée).
 * Deux documents très différents se comparent longtemps : le travail se fait par morceaux, sous une limite pour tout le
 * document, et les autres personnes sont servies entre deux morceaux (C13-200).
 */
import { parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { PdfEngineError } from "./exec";

export interface DiffLine {
  op: "same" | "add" | "del";
  /** Page du document où se trouve la ligne (A pour « del » et « same », B pour « add »). */
  page: number;
  text: string;
}
/** Page de A en face d'une page de B ; null : retirée de A, ou ajoutée dans B. */
export interface PagePair {
  a: number | null;
  b: number | null;
}

/** Même texte malgré un autre style d'apostrophe, de guillemet, de tiret ou d'espace (Word les change tout seul). Règle pure. */
const sameStyle = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’‘ʼ]/g, "'")
    .replace(/[“”„]|«\s*|\s*»/g, '"')
    .replace(/[‐‑–—−]/g, "-")
    .replace(/\u00ad/g, "");

type L = { page: number; text: string; key: string };
const MAX = 4000;
/** Rapprochements essayés dans tout le document, et entre deux pauses : 1 000 pages denses toutes changées en demandent 1,5 milliard. */
export const MOST_TRIES = 2_000_000_000;
const TRIES_PER_STEP = 5_000_000;

/** Travail compté pour tout le document, et non page par page. */
interface Work {
  left: number;
  since: number;
}
const newWork = (): Work => ({ left: MOST_TRIES, since: 0 });
const tooFar = () =>
  new PdfEngineError(
    "Ces deux documents sont trop longs et trop différents pour être comparés en une fois : comparez-les partie par partie (« Extraire des pages »).",
  );

/** Compte `tries` rapprochements sur la limite du document. */
function tired(work: Work, tries: number): boolean {
  work.left -= tries;
  if (work.left < 0) throw tooFar();
  return pauseDue(work, tries);
}

/** Vrai quand il est temps de laisser le serveur répondre aux autres demandes. Lire une page n'entame pas la limite. */
function pauseDue(work: Work, tries: number): boolean {
  work.since += tries;
  if (work.since < TRIES_PER_STEP) return false;
  work.since = 0;
  return true;
}

const linesOf = (text: string, page: number): L[] =>
  text
    .split("\n")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((line) => ({ page, text: line, key: sameStyle(line) }));

/** Les lignes de chaque page, une page à la fois. */
function* pageLines(pages: string[], work: Work): Morceaux<L[][]> {
  const out: L[][] = [];
  for (const [i, text] of pages.entries()) {
    out.push(linesOf(text, i + 1));
    if (pauseDue(work, text.length * 50)) yield;
  }
  return out;
}

type Step = { a: number | null; b: number | null };
/** Plus longue sous-suite commune de deux suites de clés, en rangs : les deux (égaux), a seul (retiré), b seul (ajouté). */
function* align(aKeys: string[], bKeys: string[], work: Work): Morceaux<Step[]> {
  const [n, m] = [aKeys.length, bKeys.length];
  // Un numéro par texte différent : deux numéros se comparent plus vite que deux longues pages.
  const ids = new Map<string, number>();
  const number = (k: string) => ids.get(k) ?? (ids.set(k, ids.size), ids.size - 1);
  const [a, b] = [Int32Array.from(aKeys, number), Int32Array.from(bKeys, number)];
  const w = m + 1;
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    if (tired(work, m)) yield;
    for (let j = m - 1; j >= 0; j--)
      t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
  }
  const out: Step[] = [];
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) out.push({ a: i++, b: j++ });
    else if (j >= m || (i < n && t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) out.push({ a: i++, b: null });
    else out.push({ a: null, b: j++ });
  }
  return out;
}

/**
 * Lignes décalées par un mot ajouté plus haut : dans un passage modifié, seules celles qui portent un mot vraiment ajouté ou
 * retiré restent signalées. Règle pure.
 */
function* withoutReflow(lines: (DiffLine & { key: string })[], work: Work): Morceaux<DiffLine[]> {
  const out: DiffLine[] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.op === "same") {
      out.push(strip(lines[i++]!));
      continue;
    }
    let end = i;
    while (end < lines.length && lines[end]!.op !== "same") end++;
    const part = lines.slice(i, end);
    const words = (op: "del" | "add") =>
      part.flatMap((l, n) => (l.op === op ? l.key.split(" ").map((w) => ({ w, n })) : []));
    const [a, b] = [words("del"), words("add")];
    const touched = new Set<number>();
    if (!a.length || !b.length || a.length > MAX || b.length > MAX) part.forEach((_, n) => touched.add(n));
    else
      for (const s of yield* trimmed(
        a.map((x) => x.w),
        b.map((x) => x.w),
        (x, y) => align(x, y, work),
      )) {
        if (s.b === null) touched.add(a[s.a!]!.n);
        if (s.a === null) touched.add(b[s.b!]!.n);
      }
    // Une ligne seulement décalée est la même des deux côtés : gardée une fois, comme ligne commune.
    part.forEach((l, n) => {
      if (touched.has(n)) out.push(strip(l));
      else if (l.op === "del") out.push({ ...strip(l), op: "same" });
    });
    i = end;
  }
  return out;
}
const strip = ({ op, page, text }: DiffLine): DiffLine => ({ op, page, text });

function* lcs(a: L[], b: L[], work: Work): Morceaux<DiffLine[]> {
  const steps = yield* trimmed(
    a.map((l) => l.key),
    b.map((l) => l.key),
    (x, y) => {
      // Une page plus longue serait comparée en partie seulement, sans que personne le sache.
      if (x.length > MAX || y.length > MAX) throw tooFar();
      return align(x, y, work);
    },
  );
  return yield* withoutReflow(
    steps.map((s) => {
      const l = s.a !== null ? a[s.a]! : b[s.b!]!;
      return { op: s.a === null ? "add" : s.b === null ? "del" : "same", ...l };
    }),
    work,
  );
}

/** Début et fin communs mis face à face, `middle` pour le reste. */
function* trimmed(a: string[], b: string[], middle: (a: string[], b: string[]) => Morceaux<Step[]>): Morceaux<Step[]> {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const inside = yield* middle(a.slice(start, a.length - end), b.slice(start, b.length - end));
  const move = (n: number | null) => (n === null ? null : n + start);
  return [
    ...Array.from({ length: start }, (_, i) => ({ a: i, b: i })),
    ...inside.map((s) => ({ a: move(s.a), b: move(s.b) })),
    ...Array.from({ length: end }, (_, i) => ({ a: a.length - end + i, b: b.length - end + i })),
  ];
}

/** Pages non reconnues entre deux pages communes : mises face à face dans l'ordre, le surplus est ajouté ou retiré. */
function inOrder(a: number[], b: number[]): Step[] {
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ a: a[i] ?? null, b: b[i] ?? null }));
}

/**
 * Pages de deux versions mises face à face : d'abord celles au texte identique, puis, entre elles, celles qui ne diffèrent
 * que par leurs chiffres (numéro de page, montant), enfin le reste dans l'ordre. Un scan, sans texte, suit son rang.
 */
export const pairPages = (aPages: string[], bPages: string[]): Promise<PagePair[]> =>
  parMorceaux(pairing(aPages, bPages, newWork()));

function* pairing(aPages: string[], bPages: string[], work: Work): Morceaux<PagePair[]> {
  /** `keys` : de la lecture la plus stricte des pages à la plus large. */
  function* match(a: string[], b: string[], keys: ((s: string) => string)[]): Morceaux<Step[]> {
    const [key, ...rest] = keys;
    if (!key || !a.length || !b.length) return inOrder([...a.keys()], [...b.keys()]);
    const read = function* (pages: string[]): Morceaux<string[]> {
      const out: string[] = [];
      for (const p of pages) {
        out.push(key(p));
        if (pauseDue(work, p.length * 50)) yield;
      }
      return out;
    };
    const steps = yield* trimmed(yield* read(a), yield* read(b), function* (x, y) {
      return x.length <= MAX && y.length <= MAX ? yield* align(x, y, work) : inOrder([...x.keys()], [...y.keys()]);
    });
    const out: Step[] = [];
    let [onlyA, onlyB]: [number[], number[]] = [[], []];
    const flush = function* (): Morceaux<void> {
      const inside = yield* match(
        onlyA.map((i) => a[i]!),
        onlyB.map((i) => b[i]!),
        rest,
      );
      out.push(...inside.map((s) => ({ a: s.a === null ? null : onlyA[s.a]!, b: s.b === null ? null : onlyB[s.b]! })));
      [onlyA, onlyB] = [[], []];
    };
    for (const s of steps)
      if (s.a !== null && s.b !== null) {
        yield* flush();
        out.push(s);
      } else if (s.a !== null) onlyA.push(s.a);
      else if (s.b !== null) onlyB.push(s.b);
    yield* flush();
    return out;
  }
  const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const steps = yield* match(aPages, bPages, [same, (s) => same(s).replace(/\d+/g, "0")]);
  return steps.map((s) => ({ a: s.a === null ? null : s.a + 1, b: s.b === null ? null : s.b + 1 }));
}

/**
 * Lignes écrites à l'identique ailleurs sur la même page : déplacées, ou lues dans un autre ordre après un nouvel
 * enregistrement. Elles sont dites à part, jamais cachées : deux prix échangés se voient encore. Règle pure.
 */
export function splitMoved(changed: DiffLine[], pairs: PagePair[]): { changed: DiffLine[]; moved: DiffLine[] } {
  const facing = new Map(pairs.map((p) => [p.a, p.b]));
  const gone = new Map<string, DiffLine[]>();
  for (const d of changed) {
    const page = d.op === "del" ? facing.get(d.page) : null;
    if (!page) continue;
    const key = `${page} ${sameStyle(d.text)}`;
    const twins = gone.get(key);
    if (twins) twins.push(d);
    else gone.set(key, [d]);
  }
  const moved: DiffLine[] = [];
  const both = new Set<DiffLine>();
  for (const d of changed) {
    const old = d.op === "add" ? gone.get(`${d.page} ${sameStyle(d.text)}`)?.pop() : undefined;
    if (!old) continue;
    both.add(d).add(old);
    moved.push(d);
  }
  return { changed: changed.filter((d) => !both.has(d)), moved };
}

/** `pairs` : pages déjà mises face à face par `pairPages`, pour ne pas refaire ce travail. */
export const lineDiff = (aPages: string[], bPages: string[], pairs?: PagePair[]): Promise<DiffLine[]> =>
  parMorceaux(diffing(aPages, bPages, pairs));

function* diffing(aPages: string[], bPages: string[], pairs?: PagePair[]): Morceaux<DiffLine[]> {
  const work = newWork();
  const [a, b] = [yield* pageLines(aPages, work), yield* pageLines(bPages, work)];
  const count = (pages: L[][]) => pages.reduce((n, p) => n + p.length, 0);
  if (count(a) <= MAX && count(b) <= MAX) return yield* lcs(a.flat(), b.flat(), work);
  const out: DiffLine[] = [];
  for (const p of pairs ?? (yield* pairing(aPages, bPages, work))) {
    const [x, y] = [p.a === null ? [] : a[p.a - 1]!, p.b === null ? [] : b[p.b - 1]!];
    for (const l of yield* lcs(x, y, work)) out.push(l);
    if (pauseDue(work, (x.length + y.length) * 1000)) yield;
  }
  return out;
}
