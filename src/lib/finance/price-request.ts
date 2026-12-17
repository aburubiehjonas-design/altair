import { D } from "./decimal";
import { Money } from "./money";
import { deliveryFee, type DeliveryFeeRule } from "./purchase";

/**
 * Comparatif d'une demande de prix à plusieurs fournisseurs (v0.165), en décimal exact.
 * Montant d'une ligne = quantité en unité de stock (colis × contenu du colis) × prix HT proposé par unité de stock, arrondi au centime.
 * Frais de livraison de chaque fournisseur selon sa règle (forfait, paliers, pourcentage) sur les lignes qu'il fournirait.
 * Deux plans : « moins cher par ligne » (une commande par fournisseur retenu, frais de chacun) et « un seul fournisseur »
 * (celui qui fournit tout au plus bas total, frais compris). Le plan conseillé est le moins cher des deux, frais compris ;
 * à égalité, un seul fournisseur (une seule livraison).
 */
export interface RfqLine {
  id: string;
  amount: string;
  packSize: string | null;
}
export interface RfqSupplier {
  id: string;
  fee: DeliveryFeeRule;
  prices: ReadonlyMap<string, string | null>;
  answered: boolean;
}

export interface RfqPlan {
  kind: "par_ligne" | "un_fournisseur";
  choice: Map<string, string>;
  bySupplier: { supplierId: string; linesHt: Money; feeHt: Money; totalHt: Money; lines: number }[];
  totalHt: Money;
  coverage: number;
}
export interface RfqComparison {
  /** Par ligne : montant proposé par fournisseur (null = ne fournit pas) et meilleur fournisseur. */
  lines: { lineId: string; quantity: D; offers: Map<string, Money | null>; bestSupplierId: string | null }[];
  /** Par fournisseur : lignes proposées, sous-total, frais et total. */
  suppliers: { supplierId: string; covered: number; linesHt: Money; feeHt: Money; totalHt: Money; complete: boolean }[];
  perLine: RfqPlan | null;
  single: RfqPlan | null;
  recommended: RfqPlan | null;
}

export const stockQuantity = (l: Pick<RfqLine, "amount" | "packSize">) =>
  l.packSize ? new D(l.amount).times(l.packSize) : new D(l.amount);
const lineAmount = (qty: D, price: string) => Money.of(qty.times(price)).round();

function plan(
  kind: RfqPlan["kind"],
  choice: Map<string, string>,
  lines: readonly RfqLine[],
  suppliers: readonly RfqSupplier[],
): RfqPlan {
  const bySupplier: RfqPlan["bySupplier"] = [];
  for (const s of suppliers) {
    const mine = lines.filter((l) => choice.get(l.id) === s.id);
    if (!mine.length) continue;
    const linesHt = Money.sum(mine.map((l) => lineAmount(stockQuantity(l), s.prices.get(l.id)!)));
    const feeHt = deliveryFee(s.fee, linesHt);
    bySupplier.push({ supplierId: s.id, linesHt, feeHt, totalHt: linesHt.add(feeHt), lines: mine.length });
  }
  return { kind, choice, bySupplier, totalHt: Money.sum(bySupplier.map((b) => b.totalHt)), coverage: choice.size };
}

export function compareRfq(lines: readonly RfqLine[], suppliers: readonly RfqSupplier[]): RfqComparison {
  const priced = (s: RfqSupplier, lineId: string) => {
    const p = s.prices.get(lineId);
    return p !== undefined && p !== null ? p : null;
  };
  const outLines = lines.map((l) => {
    const qty = stockQuantity(l);
    const offers = new Map<string, Money | null>();
    let best: { id: string; amount: Money } | null = null;
    for (const s of suppliers) {
      const p = priced(s, l.id);
      const amount = p === null ? null : lineAmount(qty, p);
      offers.set(s.id, amount);
      if (amount && (!best || amount.amount.lt(best.amount.amount))) best = { id: s.id, amount };
    }
    return { lineId: l.id, quantity: qty, offers, bestSupplierId: best?.id ?? null };
  });
  const outSuppliers = suppliers.map((s) => {
    const mine = lines.filter((l) => priced(s, l.id) !== null);
    const linesHt = Money.sum(mine.map((l) => lineAmount(stockQuantity(l), priced(s, l.id)!)));
    const feeHt = mine.length ? deliveryFee(s.fee, linesHt) : Money.zero();
    return {
      supplierId: s.id,
      covered: mine.length,
      linesHt,
      feeHt,
      totalHt: linesHt.add(feeHt),
      complete: lines.length > 0 && mine.length === lines.length,
    };
  });

  const perLineChoice = new Map(outLines.filter((l) => l.bestSupplierId).map((l) => [l.lineId, l.bestSupplierId!]));
  const perLine = perLineChoice.size ? plan("par_ligne", perLineChoice, lines, suppliers) : null;
  const full = outSuppliers.filter((s) => s.complete).sort((a, b) => a.totalHt.amount.cmp(b.totalHt.amount));
  const single = full.length
    ? plan("un_fournisseur", new Map(lines.map((l) => [l.id, full[0]!.supplierId])), lines, suppliers)
    : null;
  let recommended: RfqPlan | null = perLine;
  // Le plan « un seul fournisseur » couvre toutes les lignes : il l'emporte si le plan par ligne n'en couvre pas plus et ne coûte pas moins.
  if (
    single &&
    (!perLine || perLine.coverage <= single.coverage) &&
    (!perLine || !perLine.totalHt.amount.lt(single.totalHt.amount))
  )
    recommended = single;
  return { lines: outLines, suppliers: outSuppliers, perLine, single, recommended };
}
