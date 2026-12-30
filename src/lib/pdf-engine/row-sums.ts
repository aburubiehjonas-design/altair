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
/** Lignes parcourues au plus pour trouver le solde suivant. */
const NEXT_ROWS = 30;
/** Un solde plus petit ne prouve rien : de petits nombres se suivent par hasard dans bien des tableaux. */
const AMOUNT = 10;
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

/** Taux lus sur une ligne au plus, et leur écriture : « 10 », « -5,5 % ». */
const MOST_RATES = 4;
const RATE = /^[-−]?(\d{1,2}(?:[.,]\d{1,2})?) ?%?$/;
interface Rate {
  column: number;
  part: D;
}
type Rates = Map<Numbers, Rate[]>;
const ratesIn = (row: string[]): Rate[] =>
  row
    .slice(0, 40)
    .flatMap((text, column) => {
      const rate = text && text.length < 10 && RATE.exec(text.replace(/[\u00a0\u202f]/g, " ").trim());
      return rate ? [{ column, part: toDecimal(rate[1]!.replace(",", ".")).div(100) }] : [];
    })
    .filter(({ part }) => !part.isZero())
    .slice(0, MOST_RATES);

type Three = [number, number, number];
/** « a × b = c » : le prix affiché est arrondi, et la ligne peut porter une remise, une TVA, ou les deux. */
function isProduct(r: Numbers, at: Three, rates: Rates): boolean {
  const [a, b, total] = at.map((k) => r[k]);
  if (!a || !b || !total) return false;
  const full = a.times(b);
  const tolerance = D.max(CENT, D.min(a.abs(), b.abs()).times(HALF_CENT));
  if (near(full, total, tolerance)) return true;
  // Au-delà d'une remise de 99 % ou d'une TVA de 30 %, ce n'est pas un taux.
  if (total.abs().gt(full.abs().times("1.3")) || total.isNegative() !== full.isNegative()) return false;
  // Remise écrite en euros.
  if (r.some((n, k) => n && !at.includes(k) && near(full.minus(n.abs()), total, tolerance))) return true;
  const others = (rates.get(r) ?? []).filter(({ column }) => !at.includes(column));
  return others.some(({ part }, i) => {
    const less = full.minus(full.times(part));
    return (
      near(less, total, tolerance) ||
      near(full.plus(full.times(part)), total, tolerance) ||
      others.some((o, k) => k !== i && near(less.plus(less.times(o.part)), total, tolerance))
    );
  });
}

/** Rangs des colonnes « quantité, prix, total » que les lignes confirment. */
function* productColumns(all: Numbers[], rates: Rates, columns: number[]): Morceaux<Three | null> {
  const rows = firstOf(all);
  let best: { at: Three; right: number } | null = null;
  for (const [i, a] of columns.entries())
    for (const b of columns.slice(i + 1))
      for (const c of columns) {
        if (c === a || c === b) continue;
        yield;
        const whole = rows.filter((r) => r[a] && r[b] && r[c] && !r[c].isZero()).slice(0, SAMPLE);
        const right = whole.filter((r) => isProduct(r, [a, b, c], rates)).length;
        if (right >= ENOUGH && right >= MOSTLY * whole.length && right > (best?.right ?? 0))
          best = { at: [a, b, c], right };
      }
  return best?.at ?? null;
}

function* oddProducts(rows: Numbers[], rates: Rates, sheet: string[][], columns: number[]): Morceaux<OddRow[]> {
  const at = yield* productColumns(rows, rates, columns);
  if (!at) return [];
  const [a, b, c] = at;
  const good: boolean[] = [];
  for (const [i, r] of rows.entries()) {
    good.push(isProduct(r, at, rates));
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
        // Un relevé peut n'écrire le solde que de temps en temps : les mouvements s'ajoutent jusqu'au suivant.
        let due: D | null = null;
        let steps = 0;
        for (const r of rows) {
          if (all >= SAMPLE) break;
          const [now, move]: (D | null | undefined)[] = [r[sum], moved(r, at)];
          if (due && move) [due, steps] = [due.plus(move), steps + 1];
          if (!now) continue;
          if (due && steps && move && !move.isZero() && now.abs().gte(AMOUNT)) {
            all++;
            if (near(due, now, CENT)) right++;
          }
          [due, steps] = [now, 0];
        }
        if (right >= ENOUGH && right >= MOSTLY * all && right > (best?.right ?? 0)) best = { at, right };
      }
    }
  return best?.at ?? null;
}

/** Le solde écrit ensuite part-il de `due` ? C'est alors celui de la ligne `i` qui est mal lu, et non son montant. */
function follows(rows: Numbers[], i: number, due: D, at: Balance): boolean {
  let expected = due;
  for (const r of rows.slice(i + 1, i + 1 + NEXT_ROWS)) {
    const [move, now] = [moved(r, at), r[at.sum]];
    if (move) expected = expected.plus(move);
    if (now) return !!move && near(expected, now, CENT);
  }
  return false;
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
    const fromDue = !now || follows(rows, i, due, at);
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
  const rates: Rates = new Map();
  const filled = new Map<number, number>();
  for (const [i, row] of sheet.slice(0, MOST_ROWS).entries()) {
    const numbers = isRead(row) ? row.slice(0, 40).map((text) => numberIn(text, style)) : [];
    numbers.forEach((n, k) => n && filled.set(k, (filled.get(k) ?? 0) + 1));
    rows.push(numbers);
    if (numbers.length) rates.set(numbers, ratesIn(row));
    if (i % 200 === 199) yield;
  }
  const columns = [...filled]
    .sort((x, y) => y[1] - x[1])
    .slice(0, MOST_COLUMNS)
    .map(([k]) => k)
    .sort((x, y) => x - y);
  const products = yield* oddProducts(rows, rates, sheet, columns);
  if (products.length) return products;
  return yield* oddBalances(rows, sheet, columns);
}
