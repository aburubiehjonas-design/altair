import { D, toDecimal, FinancialInputError } from "./decimal";
import { Money } from "./money";
import { assertKnownVatRate } from "./vat";

/**
 * Calcul des montants d'une facture d'achat (FINANCIAL_RULES §9).
 * - Montant HT de ligne = quantité × prix unitaire HT, arrondi au centime (demi vers le haut).
 * - TVA calculée par taux sur la somme des HT de ce taux, puis arrondie (pratique des factures françaises,
 *   CGI art. 242 nonies A : montant de la taxe par taux).
 * - TTC = HT + TVA. Un avoir a les mêmes règles ; le signe est appliqué par l'appelant.
 */
export interface PurchaseLineInput {
  quantity: string;
  unitPriceHt: string;
  vatRate: string;
}
export interface PurchaseLineComputed {
  quantity: D;
  unitPriceHt: D;
  vatRate: D;
  lineHt: Money;
}
export interface PurchaseTotals {
  lines: PurchaseLineComputed[];
  byRate: { rate: D; ht: Money; vat: Money; ttc: Money }[];
  ht: Money;
  vat: Money;
  ttc: Money;
}

export function computePurchaseTotals(lines: readonly PurchaseLineInput[]): PurchaseTotals {
  if (!lines.length) throw new FinancialInputError("Une facture doit contenir au moins une ligne.");
  const computed = lines.map((l, i) => {
    const quantity = toDecimal(l.quantity, `quantité ligne ${i + 1}`);
    const unitPriceHt = toDecimal(l.unitPriceHt, `prix unitaire ligne ${i + 1}`);
    if (quantity.lte(0)) throw new FinancialInputError(`Ligne ${i + 1} : la quantité doit être positive.`);
    if (unitPriceHt.isNegative())
      throw new FinancialInputError(`Ligne ${i + 1} : le prix unitaire ne peut pas être négatif.`);
    const vatRate = assertKnownVatRate(l.vatRate);
    return { quantity, unitPriceHt, vatRate, lineHt: Money.of(quantity.times(unitPriceHt)).round() };
  });
  const groups = new Map<string, { rate: D; ht: Money }>();
  for (const l of computed) {
    const k = l.vatRate.toString();
    const g = groups.get(k) ?? { rate: l.vatRate, ht: Money.zero() };
    groups.set(k, { rate: g.rate, ht: g.ht.add(l.lineHt) });
  }
  const byRate = [...groups.values()]
    .sort((a, b) => b.rate.comparedTo(a.rate))
    .map((g) => {
      const vat = g.ht.mul(g.rate).round();
      return { rate: g.rate, ht: g.ht, vat, ttc: g.ht.add(vat) };
    });
  const ht = Money.sum(byRate.map((r) => r.ht));
  const vat = Money.sum(byRate.map((r) => r.vat));
  return { lines: computed, byRate, ht, vat, ttc: ht.add(vat) };
}

/** Variation relative entre deux prix unitaires, en pourcentage arrondi à 0,1. null si le prix de référence est nul. */
export function priceChangePct(previous: string, current: string): D | null {
  const p = toDecimal(previous, "prix précédent");
  const c = toDecimal(current, "prix actuel");
  if (p.isZero()) return null;
  return c.minus(p).div(p).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP);
}

/** Date d'échéance = date de facture + délai (jours calendaires), en UTC pour éviter les décalages d'heure d'été. */
export function dueDateFrom(invoiceDate: string, termsDays: number | null): string | null {
  if (termsDays == null) return null;
  const d = new Date(`${invoiceDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + termsDays);
  return d.toISOString().slice(0, 10);
}

/* ───────────── Bons de commande (FIN-PURCH-002) ───────────── */

export type DeliveryFeeMode = "none" | "fixed" | "tiers" | "percent";
export interface DeliveryFeeRule {
  mode: DeliveryFeeMode;
  fixed?: string | null;
  percent?: string | null;
  tiers?: readonly { from: string; fee: string }[] | null;
}

/** Paliers valides : seuils strictement croissants à partir de 0, frais ≥ 0. */
export function assertFeeTiers(tiers: readonly { from: string; fee: string }[]): void {
  let prev: D | null = null;
  tiers.forEach((t, i) => {
    const from = toDecimal(t.from, `palier ${i + 1}`),
      fee = toDecimal(t.fee, `frais palier ${i + 1}`);
    if (from.isNegative() || fee.isNegative())
      throw new FinancialInputError(`Palier ${i + 1} : montants positifs attendus.`);
    if (prev && !from.gt(prev))
      throw new FinancialInputError(`Palier ${i + 1} : le seuil doit être supérieur au précédent.`);
    prev = from;
  });
}

/**
 * Frais de livraison HT d'une commande selon les conditions du fournisseur.
 * Paliers : on retient le palier au seuil le plus élevé ≤ montant (seuil inclus) ; sous le premier seuil, pas de frais.
 */
export function deliveryFee(rule: DeliveryFeeRule, linesHt: Money): Money {
  switch (rule.mode) {
    case "fixed":
      return rule.fixed ? Money.of(rule.fixed).round() : Money.zero();
    case "percent":
      return rule.percent
        ? Money.of(linesHt.amount.times(toDecimal(rule.percent, "pourcentage"))).round()
        : Money.zero();
    case "tiers": {
      const tiers = [...(rule.tiers ?? [])];
      assertFeeTiers(tiers);
      let fee = Money.zero();
      for (const t of tiers) if (linesHt.amount.gte(toDecimal(t.from, "palier"))) fee = Money.of(t.fee).round();
      return fee;
    }
    default:
      return Money.zero();
  }
}

/** Nombre de colis à commander pour couvrir une quantité (arrondi au colis supérieur). */
export function packsFor(quantity: D, packSize: D | null): D {
  if (!packSize || packSize.lte(0)) return quantity;
  return quantity.div(packSize).toDecimalPlaces(0, D.ROUND_CEIL);
}
