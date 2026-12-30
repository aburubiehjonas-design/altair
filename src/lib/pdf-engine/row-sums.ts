/**
 * AltairPDF, « PDF en Excel » : lignes d'une page scannée dont les nombres ne tombent pas juste (chantier 20, tour 129). Un « 7 » lu
 * « 4 » reste un nombre comme un autre : seul le calcul de sa ligne le montre. Une facture donne quantité × prix = total, un
 * relevé donne solde précédent − débit + crédit = solde. Le document doit d'abord montrer lui-même ce calcul, ligne après ligne.
 */
import { D, toDecimal } from "@/lib/finance/decimal";
import type { Morceaux } from "@/lib/files/par-morceaux";
import { readAmount, readMeasure, type NumberStyle } from "./tables";

/** Lignes justes à réunir, et leur part, pour croire à un calcul. */
const [ENOUGH, MOSTLY] = [4, 0.6];
/** Colonnes de nombres et lignes regardées pour trouver le calcul. */
const [MOST_COLUMNS, SAMPLE] = [8, 80];
/** Une feuille est lue au plus jusque-là. */
const MOST_ROWS = 20_000;
/** Premières lignes portant des nombres, où les colonnes sont essayées une à une. */
const FIRST_ROWS = 400;
const firstOf = (rows: Numbers[]) => rows.filter((r) => r.some(Boolean)).slice(0, FIRST_ROWS);
const CENT = toDecimal("0.01");
const HALF_CENT = toDecimal("0.005");

type Numbers = (D | null)[];
/** Ligne à regarder : son rang dans la feuille, et ce qui ne va pas. */
export interface OddRow {
  row: number;
  why: string;
}
/** Case vide d'un tableau rempli partout ailleurs : le document peut l'avoir laissée vide, le doute n'est dit que si elles sont rares. */
interface Doubt extends OddRow {
  empty?: boolean;
}
const RARE = 0.25;
const settled = (odd: Doubt[], right: number): OddRow[] => {
  const rare = odd.filter((o) => o.empty).length <= RARE * right;
  return odd.filter((o) => rare || !o.empty).map(({ row, why }) => ({ row, why }));
};
const lacking = (text: string | undefined) =>
  text?.trim() ? { why: "un nombre est mal lu" } : { why: "un nombre manque", empty: true };

const near = (a: D, b: D, tolerance: D) => a.minus(b).abs().lte(tolerance);
const said = (d: D) => d.toString().replace(".", ",");

function numberIn(text: string | undefined, style: NumberStyle): D | null {
  if (!text || text.length > 24) return null;
  const value = readAmount(text, style)?.value ?? readMeasure(text, style)?.number;
  return value ? toDecimal(value) : null;
}

/** Le prix affiché est arrondi : l'écart admis grandit avec la quantité. */
const isProduct = (a: D, b: D, total: D) =>
  near(a.times(b), total, D.max(CENT, D.min(a.abs(), b.abs()).times(HALF_CENT)));

/** Rangs des colonnes « quantité, prix, total » que les lignes confirment. */
function* productColumns(all: Numbers[], columns: number[]): Morceaux<[number, number, number] | null> {
  const rows = firstOf(all);
  let best: { at: [number, number, number]; right: number } | null = null;
  for (const [i, a] of columns.entries())
    for (const b of columns.slice(i + 1)) {
      yield;
      for (const c of columns) {
        if (c === a || c === b) continue;
        const whole = rows.filter((r) => r[a] && r[b] && r[c] && !r[c].isZero()).slice(0, SAMPLE);
        const right = whole.filter((r) => isProduct(r[a]!, r[b]!, r[c]!)).length;
        if (right >= ENOUGH && right >= MOSTLY * whole.length && right > (best?.right ?? 0))
          best = { at: [a, b, c], right };
      }
    }
  return best?.at ?? null;
}

function* oddProducts(rows: Numbers[], sheet: string[][], columns: number[]): Morceaux<OddRow[]> {
  const at = yield* productColumns(rows, columns);
  if (!at) return [];
  const [a, b, c] = at;
  const good: boolean[] = [];
  for (const [i, { [a]: x, [b]: y, [c]: z }] of rows.entries()) {
    good.push(!!x && !!y && !!z && isProduct(x, y, z));
    if (i % 200 === 199) yield;
  }
  const [first, last] = [good.indexOf(true), good.lastIndexOf(true)];
  const odd: Doubt[] = [];
  // La ligne qui précède et celle qui suit ne sont regardées que si leurs nombres disent qu'elles sont du tableau.
  const [from, to] = [Math.max(0, first - 1), Math.min(rows.length - 1, last + 1)];
  for (let i = from; i <= to; i++) {
    const [x, y, z] = [rows[i]![a], rows[i]![b], rows[i]![c]];
    if (x && y && z) {
      if (!good[i]) odd.push({ row: i, why: `${said(x)} × ${said(y)} ne donne pas ${said(z)}` });
    } else if (i <= last && [x, y, z].filter(Boolean).length === 2)
      odd.push({ row: i, ...lacking(sheet[i]![at.find((k) => !rows[i]![k])!]) });
  }
  return settled(odd, good.filter(Boolean).length);
}

interface Balance {
  minus: number | null;
  plus: number | null;
  sum: number;
}
/** Mouvement d'une ligne de relevé, `null` si elle n'en porte pas. */
function moved(r: Numbers, { minus, plus }: Balance): D | null {
  const [out, into] = [minus === null ? null : r[minus], plus === null ? null : r[plus]];
  if (!out && !into) return null;
  return (into ?? toDecimal(0)).minus(out?.abs() ?? toDecimal(0));
}

/** Colonnes « débit, crédit, solde », ou « montant, solde », que les lignes confirment. */
function* balanceColumns(every: Numbers[], columns: number[]): Morceaux<Balance | null> {
  const rows = firstOf(every);
  let best: { at: Balance; right: number } | null = null;
  for (const sum of columns)
    for (const minus of [null, ...columns]) {
      yield;
      for (const plus of [null, ...columns]) {
        if (minus === plus || minus === sum || plus === sum) continue;
        const at = { minus, plus, sum };
        let [right, all] = [0, 0];
        for (let i = 1; i < rows.length && all < SAMPLE; i++) {
          const [before, after, move] = [rows[i - 1]![sum], rows[i]![sum], moved(rows[i]!, at)];
          if (!before || !after || !move || move.isZero()) continue;
          all++;
          if (near(before.plus(move), after, CENT)) right++;
        }
        if (right >= ENOUGH && right >= MOSTLY * all && right > (best?.right ?? 0)) best = { at, right };
      }
    }
  return best?.at ?? null;
}

function* oddBalances(rows: Numbers[], sheet: string[][], columns: number[]): Morceaux<OddRow[]> {
  const at = yield* balanceColumns(rows, columns);
  if (!at) return [];
  const odd: Doubt[] = [];
  let right = 0;
  let before: D | null = null;
  for (const [i, r] of rows.entries()) {
    if (i % 200 === 199) yield;
    const [now, move] = [r[at.sum] ?? null, moved(r, at)];
    if (!before || !move) {
      before = now ?? before;
      continue;
    }
    const due: D = before.plus(move);
    if (now && near(due, now, CENT)) {
      right++;
      before = now;
      continue;
    }
    // La ligne suivante part-elle du solde attendu ? C'est alors ce solde qui est mal lu, sinon le montant.
    const next = rows[i + 1];
    const [after, step] = [next?.[at.sum], next && moved(next, at)];
    const fromDue = !now || !!(after && step && near(due.plus(step), after, CENT));
    odd.push({
      row: i,
      ...(now ? { why: `solde ${said(now)}, ${said(due)} attendu` } : lacking(sheet[i]![at.sum])),
    });
    before = fromDue ? due : now;
  }
  return settled(odd, right);
}

/**
 * Lignes à vérifier d'une feuille. `isRead` : lignes venues d'une page scannée, les seules regardées. Rien n'est corrigé : un
 * document peut lui-même porter une erreur ou une remise.
 */
export function* oddRows(
  sheet: string[][],
  isRead: (row: string[]) => boolean,
  style: NumberStyle,
): Morceaux<OddRow[]> {
  const rows: Numbers[] = [];
  const filled = new Map<number, number>();
  for (const [i, row] of sheet.slice(0, MOST_ROWS).entries()) {
    const numbers = isRead(row) ? row.slice(0, 40).map((text) => numberIn(text, style)) : [];
    numbers.forEach((n, k) => n && filled.set(k, (filled.get(k) ?? 0) + 1));
    rows.push(numbers);
    if (i % 200 === 199) yield;
  }
  const columns = [...filled]
    .sort((x, y) => y[1] - x[1])
    .slice(0, MOST_COLUMNS)
    .map(([k]) => k)
    .sort((x, y) => x - y);
  const products = yield* oddProducts(rows, sheet, columns);
  if (products.length) return products;
  return yield* oddBalances(rows, sheet, columns);
}
