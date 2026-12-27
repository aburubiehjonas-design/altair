import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";
import type { Figure, Period } from "./data-status";
import { compatibleUnits, convertQuantity, isMeasureUnit, resolveItemContent, type ItemContent } from "./stock";
import { addDays } from "./recurrence";
import { ANNUAL_IMPACT_DISCLAIMER } from "./price-rise";

/**
 * Offres fournisseurs et prix normalisé (FIN-PURCH-006). Une offre = prix HT par unité d'offre et son contenu
 * (ex. colis de 5 kg, bouteille de 75 cl). Comparaison au kg, au litre, sinon à l'unité de stock elle-même.
 */
export interface ComparisonBase {
  unit: string;
  label: string;
  /**
   * Produit acheté au compte (bouteille, pièce…) dont la contenance est connue (v0.366) : la comparaison se fait au litre ou
   * au kg, et une offre exprimée dans l'unité du produit est convertie avec cette contenance (1 bouteille = 75 cl).
   */
  itemUnit?: string;
  content?: ItemContent;
}

/** Base de comparaison d'un produit : famille de son unité de stock (kg/g → kg, L/cl → L, sinon l'unité elle-même). */
export function comparisonBase(itemUnit: string): ComparisonBase {
  const units = compatibleUnits(itemUnit);
  if (units.includes("kg")) return { unit: "kg", label: "par kg" };
  if (units.includes("L")) return { unit: "L", label: "par L" };
  return { unit: itemUnit, label: `par ${itemUnit}` };
}

/**
 * Base de comparaison d'un produit avec sa contenance (v0.366, page Comparatif) : au kg ou au litre si l'unité de stock est une
 * mesure ou si la contenance d'une unité est connue (saisie ou lue dans le nom), sinon l'unité elle-même. Une offre en litres
 * et une offre à la bouteille deviennent comparables.
 */
export function comparisonBaseForItem(item: {
  name: string;
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
}): ComparisonBase {
  if (isMeasureUnit(item.unit)) return comparisonBase(item.unit);
  const content = resolveItemContent(item);
  if (!content) return comparisonBase(item.unit);
  const b = comparisonBase(content.unit);
  return { ...b, itemUnit: item.unit, content };
}

/** Quantité exprimée dans l'unité de stock ramenée dans la base (12 bouteilles de 75 cl = 9 L). null si impossible. */
export function quantityInBase(quantity: DecimalInput, itemUnit: string, base: ComparisonBase): D | null {
  try {
    if (base.content && base.itemUnit === itemUnit)
      return convertQuantity(base.content.quantity, base.content.unit, base.unit).times(
        toDecimal(quantity, "quantité"),
      );
    return convertQuantity(quantity, itemUnit, base.unit);
  } catch {
    return null;
  }
}

export interface OfferInput {
  priceHt: DecimalInput;
  contentQuantity: DecimalInput;
  contentUnit: string;
}

/** Prix ÷ contenu converti dans la base. Unité incompatible : null et motif (« Donnée manquante », jamais 0). */
export function normalizedOfferPrice(
  offer: OfferInput,
  base: ComparisonBase | string,
): { value: D | null; reason: string | null } {
  const unit = typeof base === "string" ? base : base.unit;
  let content: D;
  try {
    const withContent = typeof base !== "string" && base.content && base.itemUnit === offer.contentUnit;
    content = withContent
      ? toDecimal(offer.contentQuantity, "contenu").times(
          convertQuantity(base.content!.quantity, base.content!.unit, unit),
        )
      : convertQuantity(offer.contentQuantity, offer.contentUnit, unit);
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

export interface ComparedOffer<T> {
  offer: T;
  normalized: D | null;
  reason: string | null;
  best: boolean;
  gapPct: D | null;
}

/** Compare les offres : meilleure = plus petit prix normalisé parmi les comparables ; écart en % de chaque offre à la meilleure (0,1). */
export function compareOffers<T extends OfferInput>(
  offers: readonly T[],
  base: ComparisonBase | string,
): { rows: ComparedOffer<T>[]; best: D | null } {
  const norm = offers.map((o) => ({ o, ...normalizedOfferPrice(o, base) }));
  const comparable = norm.filter((n) => n.value !== null);
  const best = comparable.length ? comparable.map((n) => n.value!).reduce((a, b) => (b.lt(a) ? b : a)) : null;
  return {
    best,
    // Meilleure offre toujours en premier (prix ramené à la base le plus bas), puis les offres non comparables (v0.228).
    rows: [...norm]
      .sort((a, b) =>
        a.value === null ? (b.value === null ? 0 : 1) : b.value === null ? -1 : a.value.comparedTo(b.value),
      )
      .map((n) => ({
        offer: n.o,
        normalized: n.value,
        reason: n.reason,
        best: best !== null && n.value !== null && n.value.eq(best),
        gapPct:
          best !== null && n.value !== null && !best.isZero()
            ? n.value.minus(best).div(best).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
            : null,
      })),
  };
}

/** Prix par unité de stock exprimé dans la base (ex. prix au g → prix au kg). null si incompatible. */
export function normalizeStockPrice(
  pricePerItemUnit: DecimalInput,
  itemUnit: string,
  base: ComparisonBase | string,
): D | null {
  return normalizedOfferPrice({ priceHt: pricePerItemUnit, contentQuantity: "1", contentUnit: itemUnit }, base).value;
}

/**
 * Économie potentielle (Figure estimée) = (dernier prix payé normalisé − meilleure offre normalisée) × Q12 convertie dans la base.
 * Même méthode que l'impact annuel (FIN-PURCH-005). Donnée manquante sans prix payé, sans offre comparable ou sans quantité.
 */
export function potentialSaving(input: {
  lastPaidNormalized: DecimalInput | null;
  best: DecimalInput | null;
  quantity12mInBase: DecimalInput | null;
  /** Unité du produit changée dans l'année : ses quantités ne s'additionnent pas. */
  unitChanged?: boolean;
  baseLabel: string;
  firstPurchaseDate: string | null;
  today: string;
  isDemo: boolean;
  computedAt?: string;
}): Figure {
  const period: Period = { from: addDays(input.today, -364), to: input.today };
  const base = {
    key: "purchases.potential_saving",
    label: "Économie potentielle sur 12 mois (meilleure offre)",
    unit: "EUR" as const,
    period,
    sources: ["Offres fournisseurs", "Factures d'achat et réceptions — module ALTAIR Achats"],
    lastSyncAt: null,
    computedAt: input.computedAt ?? new Date().toISOString(),
    validation: "not_validated" as const,
    evidence: [],
    isDemo: input.isDemo,
    formula: `(dernier prix payé ${input.baseLabel} − meilleure offre ${input.baseLabel}) × quantité nette achetée sur 12 mois`,
  };
  const missing = (why: string): Figure => ({
    ...base,
    value: null,
    status: "missing",
    reliability: "none",
    warnings: [why, ANNUAL_IMPACT_DISCLAIMER],
  });
  if (input.lastPaidNormalized === null)
    return missing("Aucun prix payé comparable (unité incompatible ou aucun achat).");
  if (input.best === null) return missing("Aucune offre comparable.");
  if (input.unitChanged)
    return missing("Unité du produit changée depuis moins d'un an : les quantités achetées mélangent deux unités.");
  if (input.quantity12mInBase === null) return missing("Quantité achetée non convertible dans l'unité de comparaison.");
  const q = toDecimal(input.quantity12mInBase, "quantité");
  if (q.lte(0)) return missing("Aucune quantité achetée sur les 12 derniers mois.");
  const gap = toDecimal(input.lastPaidNormalized, "prix payé").minus(toDecimal(input.best, "meilleure offre"));
  const long = input.firstPurchaseDate !== null && input.firstPurchaseDate <= addDays(input.today, -365);
  const value = gap.gt(0) ? Money.of(gap.times(q)).round() : Money.zero();
  return {
    ...base,
    value: value.toFixed(),
    status: "estimated",
    reliability: long ? "high" : "medium",
    warnings: [
      ...(gap.gt(0) ? [] : ["Dernier prix payé déjà au niveau de la meilleure offre."]),
      ...(long ? [] : ["Moins de 12 mois d'historique : quantité non extrapolée."]),
      "À volume constant.",
      ANNUAL_IMPACT_DISCLAIMER,
    ],
  };
}

/**
 * Statistiques de prix par fournisseur sur les produits comparables (v0.366, page Comparatif). Entrée : pour chaque produit, le
 * meilleur prix normalisé de chaque fournisseur (au moins deux fournisseurs), le fournisseur du dernier prix payé et l'économie
 * possible du produit (positive ou null). Sortie par fournisseur :
 * - compared : produits où il est en concurrence ; cheapest : ceux où il a le meilleur prix (ex æquo compris) ;
 * - avgGapPct : moyenne simple de son écart au meilleur prix, en % arrondi à 0,1 (0 = toujours le moins cher) ;
 * - saving : somme des économies des produits dont le dernier achat s'est fait chez lui.
 */
export interface SupplierPriceStats {
  compared: number;
  cheapest: number;
  avgGapPct: D | null;
  saving: Money;
  savingProducts: number;
}
export function supplierPriceStats(
  products: readonly {
    prices: readonly { supplierId: string; normalized: DecimalInput }[];
    lastPaidSupplierId: string | null;
    saving: DecimalInput | null;
  }[],
): Map<string, SupplierPriceStats> {
  const acc = new Map<
    string,
    { compared: number; cheapest: number; gapSum: D; gaps: number; saving: Money; savingProducts: number }
  >();
  const get = (id: string) => {
    let a = acc.get(id);
    if (!a)
      acc.set(
        id,
        (a = { compared: 0, cheapest: 0, gapSum: new D(0), gaps: 0, saving: Money.zero(), savingProducts: 0 }),
      );
    return a;
  };
  for (const p of products) {
    const prices = p.prices.map((x) => ({ id: x.supplierId, v: toDecimal(x.normalized, "prix normalisé") }));
    if (new Set(prices.map((x) => x.id)).size < 2) continue;
    const best = prices.map((x) => x.v).reduce((a, b) => (b.lt(a) ? b : a));
    for (const x of prices) {
      const a = get(x.id);
      a.compared += 1;
      if (x.v.eq(best)) a.cheapest += 1;
      if (best.gt(0)) {
        a.gapSum = a.gapSum.plus(x.v.minus(best).div(best).times(100));
        a.gaps += 1;
      }
    }
    if (p.lastPaidSupplierId && p.saving !== null) {
      const s = toDecimal(p.saving, "économie");
      if (s.gt(0)) {
        const a = get(p.lastPaidSupplierId);
        a.saving = a.saving.add(Money.of(s));
        a.savingProducts += 1;
      }
    }
  }
  return new Map(
    [...acc].map(([id, a]) => [
      id,
      {
        compared: a.compared,
        cheapest: a.cheapest,
        saving: a.saving,
        savingProducts: a.savingProducts,
        avgGapPct: a.gaps ? a.gapSum.div(a.gaps).toDecimalPlaces(1, D.ROUND_HALF_UP) : null,
      },
    ]),
  );
}
