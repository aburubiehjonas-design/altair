/**
 * Inventaire express de la semaine (lot 3 de l'audit Achats, A-21). Module pur, testé seul.
 *
 * Les 20 produits qui pèsent le plus (valeur du stock attendu, ou à défaut valeur achetée depuis le dernier inventaire) sont
 * comptés en quelques minutes ; chaque ligne est comparée au stock attendu. Un écart n'est chiffré que si le stock attendu et
 * le coût unitaire sont connus : sinon « Donnée manquante », jamais 0.
 */
import { D } from "@/lib/finance";

export const EXPRESS_COUNT_SIZE = 20;

export interface ExpressCandidate {
  itemId: string;
  name: string;
  unit: string;
  /** Stock attendu (compté au dernier inventaire + entrées − sorties), null = inconnu. */
  expected: string | null;
  /** Coût unitaire HT retenu (méthode de valorisation ou dernier prix), null = inconnu. */
  unitCost: string | null;
  /** Quantité achetée depuis le dernier inventaire (repli du classement quand le stock attendu est inconnu). */
  purchased: string;
}

/** Ligne figée d'un inventaire express (stockée telle quelle). */
export interface ExpressCountLine {
  itemId: string;
  name: string;
  unit: string;
  counted: string;
  expected: string | null;
  unitCost: string | null;
  /** counted − expected (null si attendu inconnu). */
  gap: string | null;
  /** gap × coût unitaire, arrondi au centime (null si non chiffrable). */
  gapValue: string | null;
}

const positive = (v: D) => (v.isNegative() ? new D(0) : v);

/** Poids d'un produit pour le classement : valeur du stock attendu, sinon valeur achetée ; null = impossible à classer. */
export function expressWeight(c: ExpressCandidate): D | null {
  if (!c.unitCost) return null;
  const cost = new D(c.unitCost);
  if (c.expected !== null) {
    const v = positive(new D(c.expected)).mul(cost);
    if (v.gt(0)) return v;
  }
  const bought = new D(c.purchased);
  return bought.gt(0) ? bought.mul(cost) : null;
}

/** Les produits à compter cette semaine : les plus lourds d'abord, puis par nom (ordre stable). */
export function pickExpressItems(
  candidates: readonly ExpressCandidate[],
  size = EXPRESS_COUNT_SIZE,
): ExpressCandidate[] {
  return candidates
    .map((c) => ({ c, w: expressWeight(c) }))
    .filter((x): x is { c: ExpressCandidate; w: D } => x.w !== null)
    .sort((a, b) => b.w.cmp(a.w) || a.c.name.localeCompare(b.c.name, "fr"))
    .slice(0, size)
    .map((x) => x.c);
}

/** Écart d'une ligne comptée. */
export function expressLine(c: ExpressCandidate, counted: string): ExpressCountLine {
  const q = new D(counted);
  const gap = c.expected === null ? null : q.sub(new D(c.expected));
  const gapValue = gap && c.unitCost ? gap.mul(new D(c.unitCost)).toDecimalPlaces(2, D.ROUND_HALF_UP) : null;
  return {
    itemId: c.itemId,
    name: c.name,
    unit: c.unit,
    counted: q.toFixed(),
    expected: c.expected,
    unitCost: c.unitCost,
    gap: gap ? gap.toFixed() : null,
    gapValue: gapValue ? gapValue.toFixed(2) : null,
  };
}

/** Somme des écarts chiffrés ; null si aucune ligne n'est chiffrable. */
export function expressGapTotal(lines: readonly ExpressCountLine[]): string | null {
  const known = lines.filter((l) => l.gapValue !== null);
  if (!known.length) return null;
  return known.reduce((s, l) => s.add(new D(l.gapValue!)), new D(0)).toFixed(2);
}

/** Produits comptés que le total des écarts ne chiffre pas (stock attendu ou coût inconnu) : à dire à côté du total (C03-319). */
export const expressUnvalued = (lines: readonly ExpressCountLine[]): number =>
  lines.filter((l) => l.gapValue === null).length;

/** Lundi (Europe/Paris) de la semaine d'une date « AAAA-MM-JJ ». */
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const wd = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - wd);
  return d.toISOString().slice(0, 10);
}
