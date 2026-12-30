/**
 * AltairPDF, « PDF en Excel » : un tableau qui se suit d'une page à l'autre garde les mêmes colonnes (chantier 20, tour 126).
 * Une page de relevé sans aucun crédit perdait cette colonne : le solde se lisait alors sous « Crédit ». Règles pures.
 */
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { clashes, inColumns, joinHeads, type Block } from "./tables";

type Band = [number, number];
type Free = NonNullable<Block["free"]>;
/** Même tableau sur plusieurs pages : ses colonnes réunies, et ses parties. */
interface Chain {
  cols: Band[];
  parts: Block[];
}

/** Deux bords au même endroit, en points. */
const SAME = 1.5;
/** Colonnes qui se retrouvent au même endroit, au moins : deux textes côte à côte ne sont pas un tableau qui continue. */
const LEAST = 3;
/** Tableaux d'une page suivis à la page d'après, et colonnes comparées, au plus. */
const MOST_CHAINS = 12;
const MOST_COLUMNS = 200;

/** Colonnes de `a` et de `b` réunies ; null si deux colonnes de l'un n'en font qu'une dans l'autre. */
export function together(a: Band[], b: Band[]): Band[] | null {
  const all = [...a.map((c) => ({ c, of: 0 })), ...b.map((c) => ({ c, of: 1 }))].sort((x, y) => x.c[0] - y.c[0]);
  const out: Band[] = [];
  let seen = [0, 0];
  for (const { c, of } of all) {
    const last = out.at(-1);
    if (last && c[0] < last[1]) last[1] = Math.max(last[1], c[1]);
    else {
      out.push([c[0], c[1]]);
      seen = [0, 0];
    }
    if (++seen[of]! > 1) return null;
  }
  return out;
}

/** Colonnes qui commencent ou finissent au même endroit des deux côtés. */
const shared = (a: Band[], b: Band[]) =>
  a.filter(([x0, x1]) => b.some(([y0, y1]) => Math.abs(x0 - y0) < SAME || Math.abs(x1 - y1) < SAME)).length;

/** Le tableau de la page d'avant que `free` continue, et leurs colonnes réunies. */
function follows(free: Free, open: Chain[]): { chain: Chain; cols: Band[] } | null {
  let best: { chain: Chain; cols: Band[]; score: number } | null = null;
  for (const chain of open) {
    const score = shared(chain.cols, free.cols);
    if (score < LEAST || score < free.cols.length - 1 || score <= (best?.score ?? 0)) continue;
    const cols = together(chain.cols, free.cols);
    if (cols) best = { chain, cols, score };
  }
  return best;
}

/** Colonne vide de la première page : son titre, à gauche des montants d'une autre page, est le leur. */
function titled(cols: Band[], parts: Block[]): Band[] {
  const rows = parts.flatMap((b) => b.free!.rows);
  const text = (r: (typeof rows)[number]) => r.cells.map((c) => c.text).join(" ");
  const head = rows[0]!;
  return joinHeads([head, ...rows.filter((r) => r.cells.length === 1 || text(r) !== text(head))], cols);
}

/** Range dans les mêmes colonnes les parties d'un tableau étalé sur plusieurs pages ; une colonne vide y garde sa place. */
export function* alignPages(pages: Block[][]): Morceaux<void> {
  const tired = compteur();
  const chains: Chain[] = [];
  let open: Chain[] = [];
  for (const blocks of pages) {
    const next: Chain[] = [];
    for (const b of blocks) {
      if (!b.free || b.free.cols.length > MOST_COLUMNS || next.length >= MOST_CHAINS) continue;
      const found = follows(b.free, open);
      if (found) {
        found.chain.cols = found.cols;
        found.chain.parts.push(b);
        open = open.filter((c) => c !== found.chain);
        next.push(found.chain);
      } else {
        const chain = { cols: b.free.cols, parts: [b] };
        chains.push(chain);
        next.push(chain);
      }
      if (tired(b.free.cols.length * 200)) yield;
    }
    open = next;
  }
  for (const { cols: all, parts } of chains) {
    const cols = parts.length > 1 ? titled(all, parts) : all;
    for (const b of parts) {
      const { rows, cols: own } = b.free!;
      if (cols.length <= own.length) continue;
      if (tired(rows.length * 200)) yield;
      if (clashes(rows, cols) <= clashes(rows, own)) b.grid = inColumns(rows, cols);
    }
  }
}
