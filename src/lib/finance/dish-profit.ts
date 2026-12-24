/**
 * Bénéfice par plat vendu (FIN-PROFIT-005, v0.141.0) : pour chaque plat de la carte vendu sur la période,
 *  - coût matière = coût de la fiche technique (prix d'achat connus, Pennylane compris) × quantité vendue ;
 *  - marge sur coût matière = CA HT − coût matière ;
 *  - part des charges = CA HT du plat × (masse salariale + autres charges de la période) ÷ CA HT de la période ;
 *  - bénéfice avant impôt = marge − part des charges ; impôt estimé = bénéfice positif × taux effectif de la période ;
 *  - bénéfice après impôt = avant impôt − impôt. Tout au centime, sans flottant.
 * La répartition des charges au prorata du CA est une convention de gestion (affichée comme telle), pas une règle comptable.
 * L'écart entre le coût matière théorique (fiches) et le coût des marchandises réel (achats, inventaires) est montré :
 * pertes, offerts, portions, ventes sans fiche.
 */
import { D, toDecimal } from "./decimal";
import { Money } from "./money";
import type { ProfitLine } from "./profit";

export interface DishInput {
  key: string;
  label: string;
  group: string;
  quantity: D;
  revenueHt: Money;
  unitCost: Money | null;
}

export interface DishProfitRow {
  key: string;
  label: string;
  group: string;
  quantity: string;
  revenueHt: string;
  materialCost: string | null;
  margin: string | null;
  overhead: string | null;
  profitBeforeTax: string | null;
  tax: string | null;
  profitAfterTax: string | null;
  /** Par plat vendu (÷ quantité). */
  unitPrice: string | null;
  unitProfitBeforeTax: string | null;
  unitProfitAfterTax: string | null;
}

export interface DishProfitResult {
  rows: DishProfitRow[];
  /** (masse salariale + autres charges) ÷ CA HT de la période × 100, null si inconnu. */
  overheadRatePct: string | null;
  taxRatePct: string | null;
  totals: {
    revenueHt: string;
    materialCost: string | null;
    margin: string | null;
    profitBeforeTax: string | null;
    profitAfterTax: string | null;
  };
  /** C19-072 : plats au coût inconnu : dans le CA total, mais pas dans la marge ni dans le bénéfice ; null s'il n'y en a pas. */
  uncosted: { count: number; revenueHt: string } | null;
  /** Coût matière théorique des plats chiffrés vs coût des marchandises réel de la période. */
  materialGap: { theoretical: string; actual: string | null; diff: string | null } | null;
  /** Part du CA HT de la période couverte par les plats chiffrés, en %. */
  revenueCoveragePct: string | null;
}

const m = (f: { value: string | null }) => (f.value === null ? null : Money.of(f.value));
const cents = (x: D) => x.toDecimalPlaces(2, D.ROUND_HALF_UP);

export function dishProfits(dishes: readonly DishInput[], period: ProfitLine): DishProfitResult {
  const rev = m(period.revenueHt),
    pay = m(period.payroll),
    other = m(period.otherCharges);
  const overheadRate = rev && !rev.isZero() && pay && other ? pay.add(other).amount.div(rev.amount) : null;
  const before = m(period.profitBeforeTax),
    tax = m(period.tax);
  // Taux effectif de la période (impôt ÷ bénéfice avant impôt). Impôt inconnu (taux « Donnée manquante ») ou bénéfice nul :
  // taux inconnu, jamais 0 % (NEW-005) ; les plats affichent alors « Donnée manquante » après impôt.
  const taxRate = before && tax && !before.amount.isZero() ? tax.amount.div(before.amount) : null;

  const rows: DishProfitRow[] = dishes
    .map((d) => {
      const q = d.quantity;
      const revenue = d.revenueHt.amount;
      const material = d.unitCost ? cents(d.unitCost.amount.times(q)) : null;
      const margin = material === null ? null : revenue.minus(material);
      const overhead = overheadRate === null ? null : cents(revenue.times(overheadRate));
      const pbt = margin === null || overhead === null ? null : margin.minus(overhead);
      const t = pbt === null || taxRate === null ? null : pbt.gt(0) ? cents(pbt.times(taxRate)) : new D(0);
      const pat = pbt === null || t === null ? null : pbt.minus(t);
      const per = (x: D | null) => (x === null || q.isZero() ? null : cents(x.div(q)).toFixed(2));
      return {
        key: d.key,
        label: d.label,
        group: d.group,
        quantity: q.toString(),
        revenueHt: cents(revenue).toFixed(2),
        materialCost: material?.toFixed(2) ?? null,
        margin: margin?.toFixed(2) ?? null,
        overhead: overhead?.toFixed(2) ?? null,
        profitBeforeTax: pbt?.toFixed(2) ?? null,
        tax: t?.toFixed(2) ?? null,
        profitAfterTax: pat?.toFixed(2) ?? null,
        unitPrice: per(revenue),
        unitProfitBeforeTax: per(pbt),
        unitProfitAfterTax: per(pat),
      };
    })
    .sort((a, b) => {
      if (a.profitAfterTax === null || b.profitAfterTax === null)
        return (
          (a.profitAfterTax === null ? 1 : 0) - (b.profitAfterTax === null ? 1 : 0) ||
          a.label.localeCompare(b.label, "fr")
        );
      return toDecimal(b.profitAfterTax).cmp(toDecimal(a.profitAfterTax)) || a.label.localeCompare(b.label, "fr");
    });

  const sum = (k: keyof DishProfitRow) => {
    const known = rows.filter((r) => r[k] !== null);
    return known.length ? known.reduce((a, r) => a.plus(toDecimal(r[k] as string)), new D(0)).toFixed(2) : null;
  };
  const revenueAll = rows.reduce((a, r) => a.plus(toDecimal(r.revenueHt)), new D(0));
  const costed = rows.filter((r) => r.materialCost !== null);
  const theoretical = costed.reduce((a, r) => a.plus(toDecimal(r.materialCost!)), new D(0));
  const actual = m(period.costOfGoods);
  const costedRevenue = costed.reduce((a, r) => a.plus(toDecimal(r.revenueHt)), new D(0));
  return {
    rows,
    overheadRatePct:
      overheadRate === null ? null : overheadRate.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    taxRatePct: taxRate === null ? null : taxRate.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    totals: {
      revenueHt: revenueAll.toFixed(2),
      materialCost: sum("materialCost"),
      margin: sum("margin"),
      profitBeforeTax: sum("profitBeforeTax"),
      profitAfterTax: sum("profitAfterTax"),
    },
    uncosted:
      costed.length < rows.length
        ? { count: rows.length - costed.length, revenueHt: revenueAll.minus(costedRevenue).toFixed(2) }
        : null,
    materialGap: costed.length
      ? {
          theoretical: theoretical.toFixed(2),
          actual: actual?.toFixed() ?? null,
          diff: actual ? actual.amount.minus(theoretical).toFixed(2) : null,
        }
      : null,
    revenueCoveragePct:
      rev && !rev.isZero()
        ? costedRevenue.div(rev.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1)
        : null,
  };
}
