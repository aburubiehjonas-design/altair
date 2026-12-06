import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";
import type { Figure, Period } from "./data-status";
import { compatibleUnits, convertQuantity } from "./stock";
import { addDays } from "./recurrence";
import { ANNUAL_IMPACT_DISCLAIMER } from "./price-rise";

/**
 * Offres fournisseurs et prix normalisé (FIN-PURCH-006). Une offre = prix HT par unité d'offre et son contenu
 * (ex. colis de 5 kg, bouteille de 75 cl). Comparaison au kg, au litre, sinon à l'unité de stock elle-même.
 */
export interface ComparisonBase { unit: string; label: string }

/** Base de comparaison d'un produit : famille de son unité de stock (kg/g → kg, L/cl → L, sinon l'unité elle-même). */
export function comparisonBase(itemUnit: string): ComparisonBase {
  const units = compatibleUnits(itemUnit);
  if (units.includes("kg")) return { unit: "kg", label: "par kg" };
  if (units.includes("L")) return { unit: "L", label: "par L" };
  return { unit: itemUnit, label: `par ${itemUnit}` };
}

export interface OfferInput { priceHt: DecimalInput; contentQuantity: DecimalInput; contentUnit: string }

/** Prix ÷ contenu converti dans la base. Unité incompatible : null et motif (« Donnée manquante », jamais 0). */
export function normalizedOfferPrice(offer: OfferInput, base: ComparisonBase | string): { value: D | null; reason: string | null } {
  const unit = typeof base === "string" ? base : base.unit;
  let content: D;
  try {
    content = convertQuantity(offer.contentQuantity, offer.contentUnit, unit);
  } catch {
    return { value: null, reason: `unité incompatible : ${offer.contentUnit} ↔ ${unit}` };
  }
  if (content.lte(0)) return { value: null, reason: "contenu nul" };
  return { value: toDecimal(offer.priceHt, "prix de l'offre").div(content), reason: null };
}

/**
 * Prix HT d'une offre par unité de stock du produit (préremplissage des bons de commande et des brouillons, K-122) :
 * prix ÷ contenu converti dans l'unité de stock, 6 décimales (arrondi au plus proche). null si l'unité est incompatible,
 * le contenu nul ou le prix nul : on retombe alors sur le dernier prix connu, jamais sur 0.
 */
export function offerUnitPrice(offer: OfferInput, itemUnit: string): D | null {
  const { value } = normalizedOfferPrice(offer, itemUnit);
  if (value === null || !value.gt(0)) return null;
  return value.toDecimalPlaces(6, D.ROUND_HALF_UP);
}

export interface ComparedOffer<T> { offer: T; normalized: D | null; reason: string | null; best: boolean; gapPct: D | null }

/** Compare les offres : meilleure = plus petit prix normalisé parmi les comparables ; écart en % de chaque offre à la meilleure (0,1). */
export function compareOffers<T extends OfferInput>(offers: readonly T[], base: ComparisonBase | string): { rows: ComparedOffer<T>[]; best: D | null } {
  const norm = offers.map((o) => ({ o, ...normalizedOfferPrice(o, base) }));
  const comparable = norm.filter((n) => n.value !== null);
  const best = comparable.length ? comparable.map((n) => n.value!).reduce((a, b) => (b.lt(a) ? b : a)) : null;
  return {
    best,
    // Meilleure offre toujours en premier (prix ramené à la base le plus bas), puis les offres non comparables (v0.228).
    rows: [...norm].sort((a, b) => (a.value === null ? (b.value === null ? 0 : 1) : b.value === null ? -1 : a.value.comparedTo(b.value))).map((n) => ({
      offer: n.o, normalized: n.value, reason: n.reason,
      best: best !== null && n.value !== null && n.value.eq(best),
      gapPct: best !== null && n.value !== null && !best.isZero() ? n.value.minus(best).div(best).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP) : null,
    })),
  };
}

/** Prix par unité de stock exprimé dans la base (ex. prix au g → prix au kg). null si incompatible. */
export function normalizeStockPrice(pricePerItemUnit: DecimalInput, itemUnit: string, base: ComparisonBase | string): D | null {
  return normalizedOfferPrice({ priceHt: pricePerItemUnit, contentQuantity: "1", contentUnit: itemUnit }, base).value;
}

/**
 * Économie potentielle (Figure estimée) = (dernier prix payé normalisé − meilleure offre normalisée) × Q12 convertie dans la base.
 * Même méthode que l'impact annuel (FIN-PURCH-005). Donnée manquante sans prix payé, sans offre comparable ou sans quantité.
 */
export function potentialSaving(input: {
  lastPaidNormalized: DecimalInput | null; best: DecimalInput | null; quantity12mInBase: DecimalInput | null; baseLabel: string;
  firstPurchaseDate: string | null; today: string; isDemo: boolean; computedAt?: string;
}): Figure {
  const period: Period = { from: addDays(input.today, -364), to: input.today };
  const base = {
    key: "purchases.potential_saving", label: "Économie potentielle sur 12 mois (meilleure offre)", unit: "EUR" as const, period,
    sources: ["Offres fournisseurs", "Factures d'achat et réceptions — module ALTAIR Achats"], lastSyncAt: null,
    computedAt: input.computedAt ?? new Date().toISOString(), validation: "not_validated" as const, evidence: [], isDemo: input.isDemo,
    formula: `(dernier prix payé ${input.baseLabel} − meilleure offre ${input.baseLabel}) × quantité nette achetée sur 12 mois`,
  };
  const missing = (why: string): Figure => ({ ...base, value: null, status: "missing", reliability: "none", warnings: [why, ANNUAL_IMPACT_DISCLAIMER] });
  if (input.lastPaidNormalized === null) return missing("Aucun prix payé comparable (unité incompatible ou aucun achat).");
  if (input.best === null) return missing("Aucune offre comparable.");
  if (input.quantity12mInBase === null) return missing("Quantité achetée non convertible dans l'unité de comparaison.");
  const q = toDecimal(input.quantity12mInBase, "quantité");
  if (q.lte(0)) return missing("Aucune quantité achetée sur les 12 derniers mois.");
  const gap = toDecimal(input.lastPaidNormalized, "prix payé").minus(toDecimal(input.best, "meilleure offre"));
  const long = input.firstPurchaseDate !== null && input.firstPurchaseDate <= addDays(input.today, -365);
  const value = gap.gt(0) ? Money.of(gap.times(q)).round() : Money.zero();
  return {
    ...base, value: value.toFixed(), status: "estimated", reliability: long ? "high" : "medium",
    warnings: [
      ...(gap.gt(0) ? [] : ["Dernier prix payé déjà au niveau de la meilleure offre."]),
      ...(long ? [] : ["Moins de 12 mois d'historique : quantité non extrapolée."]),
      "À volume constant.", ANNUAL_IMPACT_DISCLAIMER,
    ],
  };
}
