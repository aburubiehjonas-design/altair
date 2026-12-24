/**
 * ALTAÏR PDF : différence ligne à ligne entre deux textes de PDF (comparaison de versions). Règle pure.
 * Plus longue sous-suite commune ; au-delà de 4 000 lignes de chaque côté, les pages sont d'abord mises face à face
 * (une page ajoutée au début ne décale pas les suivantes), puis comparées une à une (mémoire bornée).
 */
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

const linesOf = (pages: string[]): L[] =>
  pages.flatMap((t, i) =>
    t
      .split("\n")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .map((text) => ({ page: i + 1, text, key: sameStyle(text) })),
  );

type Step = { a: number | null; b: number | null };
/** Plus longue sous-suite commune de deux suites de clés, en rangs : les deux (égaux), a seul (retiré), b seul (ajouté). */
function align(a: string[], b: string[]): Step[] {
  const [n, m] = [a.length, b.length];
  const w = m + 1;
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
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
function withoutReflow(lines: (DiffLine & { key: string })[]): DiffLine[] {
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
      for (const s of align(
        a.map((x) => x.w),
        b.map((x) => x.w),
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

function lcs(a: L[], b: L[]): DiffLine[] {
  const steps = align(
    a.map((l) => l.key),
    b.map((l) => l.key),
  );
  return withoutReflow(
    steps.map((s) => {
      const l = s.a !== null ? a[s.a]! : b[s.b!]!;
      return { op: s.a === null ? "add" : s.b === null ? "del" : "same", ...l };
    }),
  );
}

/** Début et fin communs mis face à face, `middle` pour le reste. */
function trimmed(a: string[], b: string[], middle: (a: string[], b: string[]) => Step[]): Step[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const inside = middle(a.slice(start, a.length - end), b.slice(start, b.length - end));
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
export function pairPages(aPages: string[], bPages: string[]): PagePair[] {
  const match = (a: string[], b: string[], keys: ((s: string) => string)[]): Step[] => {
    const [key, ...rest] = keys;
    if (!key || !a.length || !b.length) return inOrder([...a.keys()], [...b.keys()]);
    const steps = trimmed(a.map(key), b.map(key), (x, y) =>
      x.length <= MAX && y.length <= MAX ? align(x, y) : inOrder([...x.keys()], [...y.keys()]),
    );
    const out: Step[] = [];
    let [onlyA, onlyB]: [number[], number[]] = [[], []];
    const flush = () => {
      const inside = match(
        onlyA.map((i) => a[i]!),
        onlyB.map((i) => b[i]!),
        rest,
      );
      out.push(...inside.map((s) => ({ a: s.a === null ? null : onlyA[s.a]!, b: s.b === null ? null : onlyB[s.b]! })));
      [onlyA, onlyB] = [[], []];
    };
    for (const s of steps)
      if (s.a !== null && s.b !== null) {
        flush();
        out.push(s);
      } else if (s.a !== null) onlyA.push(s.a);
      else if (s.b !== null) onlyB.push(s.b);
    flush();
    return out;
  };
  const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const steps = match(aPages, bPages, [same, (s) => same(s).replace(/\d+/g, "0")]);
  return steps.map((s) => ({ a: s.a === null ? null : s.a + 1, b: s.b === null ? null : s.b + 1 }));
}

export function lineDiff(aPages: string[], bPages: string[]): DiffLine[] {
  const a = linesOf(aPages),
    b = linesOf(bPages);
  if (a.length <= MAX && b.length <= MAX) return lcs(a, b);
  const of = (pages: string[], n: number | null) =>
    n === null
      ? []
      : linesOf([pages[n - 1]!])
          .slice(0, MAX)
          .map((l) => ({ ...l, page: n }));
  return pairPages(aPages, bPages).flatMap((p) => lcs(of(aPages, p.a), of(bPages, p.b)));
}
