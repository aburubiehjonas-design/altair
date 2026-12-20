/**
 * ALTAÏR PDF : différence ligne à ligne entre deux textes de PDF (comparaison de versions). Règle pure.
 * Plus longue sous-suite commune ; au-delà de 4 000 lignes de chaque côté, comparaison page par page (mémoire bornée).
 */
export interface DiffLine {
  op: "same" | "add" | "del";
  /** Page du document où se trouve la ligne (A pour « del » et « same », B pour « add »). */
  page: number;
  text: string;
}

type L = { page: number; text: string; key: string };
const MAX = 4000;

const linesOf = (pages: string[]): L[] =>
  pages.flatMap((t, i) =>
    t
      .split("\n")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .map((text) => ({ page: i + 1, text, key: text.toLowerCase() })),
  );

function lcs(a: L[], b: L[]): DiffLine[] {
  const n = a.length,
    m = b.length;
  const t = new Uint16Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i * (m + 1) + j] =
        a[i]!.key === b[j]!.key
          ? t[(i + 1) * (m + 1) + j + 1]! + 1
          : Math.max(t[(i + 1) * (m + 1) + j]!, t[i * (m + 1) + j + 1]!);
  const out: DiffLine[] = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (a[i]!.key === b[j]!.key) {
      out.push({ op: "same", page: a[i]!.page, text: a[i]!.text });
      i++;
      j++;
    } else if (t[(i + 1) * (m + 1) + j]! >= t[i * (m + 1) + j + 1]!) {
      out.push({ op: "del", page: a[i]!.page, text: a[i]!.text });
      i++;
    } else {
      out.push({ op: "add", page: b[j]!.page, text: b[j]!.text });
      j++;
    }
  }
  for (; i < n; i++) out.push({ op: "del", page: a[i]!.page, text: a[i]!.text });
  for (; j < m; j++) out.push({ op: "add", page: b[j]!.page, text: b[j]!.text });
  return out;
}

export function lineDiff(aPages: string[], bPages: string[]): DiffLine[] {
  const a = linesOf(aPages),
    b = linesOf(bPages);
  if (a.length <= MAX && b.length <= MAX) return lcs(a, b);
  const out: DiffLine[] = [];
  for (let p = 0; p < Math.max(aPages.length, bPages.length); p++)
    out.push(
      ...lcs(linesOf([aPages[p] ?? ""]).slice(0, MAX), linesOf([bPages[p] ?? ""]).slice(0, MAX)).map((d) => ({
        ...d,
        page: p + 1,
      })),
    );
  return out;
}
