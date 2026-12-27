import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";
import type { Figure, Period } from "./data-status";
import { priceChangePct } from "./purchase";
import { addDays } from "./recurrence";

/**
 * Achats rentables (FINANCIAL_RULES §18, FIN-PURCH-004 et 005, ADR-090).
 * Seuil de hausse unifié et paramétrable, mesure d'une hausse sur une fenêtre glissante et impact annuel « à volume constant ».
 * Aucun flottant : chaînes décimales, `D` et `Money`.
 */

/**
 * Défaut du cahier des charges : « Si une facture fournisseur augmente de plus de 5 %, générer une alerte »
 * (docs/produit/ALTAIR_MASTER_PLAN.md l. 1284 et 2293, comparaison stricte) et « … a augmenté de 12 % en trois mois » (l. 270 et 1891, fenêtre de 3 mois = 90 jours).
 */
export const DEFAULT_PRICE_RISE = { pct: "5", windowDays: 90 } as const;

export type ControlOrigin = "cahier_des_charges" | "organisation" | "etablissement" | "defaut";
export const CONTROL_ORIGIN_LABEL: Record<ControlOrigin, string> = {
  // « cahier des charges » ne parlait qu'à l'équipe ALTAIR (audit Achats du 23/12, tour 7) : même mot que les autres défauts.
  cahier_des_charges: "par défaut",
  organisation: "tous les établissements",
  etablissement: "établissement",
  defaut: "par défaut",
};

/** Ligne de réglage (organisation ou établissement) : null = hériter. */
export interface PurchaseControlRow {
  riseThresholdPct: string | null;
  riseWindowDays: number | null;
  receptionTolerancePct: string | null;
  /** Audit Achats du 20/12/2026, lot 2 (absents des anciennes lignes = hériter). */
  priceTolerancePct?: string | null;
  requireCustomerRef?: boolean | null;
}

export interface PurchaseControl {
  /** Seuil de hausse en % (chaîne décimale), comparaison stricte. */
  riseThresholdPct: string;
  /** Fenêtre de mesure de la hausse, en jours. */
  riseWindowDays: number;
  /** Tolérance de réception en % ; null = tolérance 0 (tout écart est signalé, aucune valeur inventée). */
  receptionTolerancePct: string | null;
  /** Tolérance d'écart de prix en % ; null = 0 (tout écart de prix est signalé). */
  priceTolerancePct: string | null;
  /** Envoi bloqué sans numéro client chez le fournisseur ; false par défaut (simple avertissement). */
  requireCustomerRef: boolean;
  origin: {
    riseThresholdPct: ControlOrigin;
    riseWindowDays: ControlOrigin;
    receptionTolerancePct: ControlOrigin;
    priceTolerancePct: ControlOrigin;
    requireCustomerRef: ControlOrigin;
  };
}

const clean = (v: string | null | undefined) =>
  v === null || v === undefined ? null : toDecimal(v, "seuil").toString();

/** Résolution champ par champ : réglage de l'établissement, sinon de l'organisation, sinon défaut du cahier des charges. */
export function resolvePurchaseControl(
  org: PurchaseControlRow | null,
  est: PurchaseControlRow | null,
): PurchaseControl {
  const pick = <T>(
    e: T | null | undefined,
    o: T | null | undefined,
    def: T,
    defOrigin: ControlOrigin,
  ): [T, ControlOrigin] =>
    e !== null && e !== undefined
      ? [e, "etablissement"]
      : o !== null && o !== undefined
        ? [o, "organisation"]
        : [def, defOrigin];
  const [pct, pctO] = pick(
    clean(est?.riseThresholdPct),
    clean(org?.riseThresholdPct),
    DEFAULT_PRICE_RISE.pct as string,
    "cahier_des_charges",
  );
  const [days, daysO] = pick(
    est?.riseWindowDays,
    org?.riseWindowDays,
    DEFAULT_PRICE_RISE.windowDays as number,
    "cahier_des_charges",
  );
  const [tol, tolO] = pick<string | null>(
    clean(est?.receptionTolerancePct),
    clean(org?.receptionTolerancePct),
    null,
    "defaut",
  );
  const [ptol, ptolO] = pick<string | null>(
    clean(est?.priceTolerancePct),
    clean(org?.priceTolerancePct),
    null,
    "defaut",
  );
  const [ref, refO] = pick<boolean>(est?.requireCustomerRef, org?.requireCustomerRef, false, "defaut");
  return {
    riseThresholdPct: pct,
    riseWindowDays: days,
    receptionTolerancePct: tol,
    priceTolerancePct: ptol,
    requireCustomerRef: ref,
    origin: {
      riseThresholdPct: pctO,
      riseWindowDays: daysO,
      receptionTolerancePct: tolO,
      priceTolerancePct: ptolO,
      requireCustomerRef: refO,
    },
  };
}

/** Hausse au-delà du seuil (strictement supérieure). */
export function isPriceRise(pct: DecimalInput | null, thresholdPct: DecimalInput): boolean {
  if (pct === null) return false;
  return toDecimal(pct, "variation").gt(toDecimal(thresholdPct, "seuil"));
}

export type PriceRiseStatus = "hausse_forte" | "hausse" | "baisse" | "identique" | "nouveau";

/** Statut d'une variation de prix (aperçu de mercuriale) au seuil donné : remplace l'ancien seuil fixe de 20 %. */
export function priceRiseStatus(
  oldPrice: string | null,
  newPrice: string,
  variation: D | null,
  thresholdPct: DecimalInput,
): PriceRiseStatus {
  if (oldPrice === null) return "nouveau";
  if (variation === null) return toDecimal(newPrice, "prix").isZero() ? "identique" : "hausse";
  if (isPriceRise(variation, thresholdPct)) return "hausse_forte";
  return variation.gt(0) ? "hausse" : variation.lt(0) ? "baisse" : "identique";
}

/** Libellé d'un pourcentage de seuil à la française : « 20 », « 5,5 » (pas de décimale inutile). */
export const fmtThreshold = (pct: DecimalInput) => toDecimal(pct, "seuil").toString().replace(".", ",");

export type RisePriceSource = "facture" | "reception" | "catalogue" | "transfert" | "pennylane";
export interface RisePoint {
  price: string;
  date: string;
  source: RisePriceSource;
  supplier?: string | null;
}
export interface RiseMeasure {
  reference: RisePoint | null;
  current: RisePoint | null;
  /** (P1 − P0) ÷ P0 × 100 arrondi à 0,1 ; null si P0 ou P1 manquant ou P0 = 0. */
  pct: D | null;
  /** Date de P1 dans la fenêtre [début ; aujourd'hui]. */
  currentInWindow: boolean;
  /** P0 est le premier prix connu dans la fenêtre (aucun prix au plus tard au début de la fenêtre). */
  referenceInsideWindow: boolean;
  method: string;
}

const fr = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "date inconnue");

/** Mesure d'une hausse sur la fenêtre : P0 = dernier prix au plus tard au début (à défaut, premier prix de la fenêtre), P1 = dernier prix connu. */
export function measureRise(input: {
  reference: RisePoint | null;
  firstInWindow?: RisePoint | null;
  current: RisePoint | null;
  windowStart: string;
}): RiseMeasure {
  const insideRef = !input.reference && !!input.firstInWindow;
  const reference = input.reference ?? input.firstInWindow ?? null;
  const current = input.current;
  // Deux prix différents du même jour et de sources différentes, sans rien avant (produit créé puis livré dans la journée) :
  // l'ordre est inconnu, une livraison plus chère s'affichait comme une baisse (C03-037).
  const sameDay =
    insideRef &&
    !!reference &&
    !!current &&
    reference.date === current.date &&
    reference.source !== current.source &&
    !toDecimal(reference.price).eq(toDecimal(current.price));
  // Un seul prix connu, comparé à lui-même : « 0 % » annonçait une stabilité que rien ne prouve (C03-235).
  const single =
    insideRef &&
    !!reference &&
    !!current &&
    reference.date === current.date &&
    reference.source === current.source &&
    toDecimal(reference.price).eq(toDecimal(current.price));
  const pct = reference && current && !sameDay && !single ? priceChangePct(reference.price, current.price) : null;
  const currentInWindow = !!current && current.date >= input.windowStart;
  const method =
    !reference || !current
      ? "Hausse : Donnée manquante (aucun prix de référence ou aucun prix courant)."
      : single
        ? `Hausse : Donnée manquante (un seul prix connu, le ${fr(current.date)}).`
        : sameDay
          ? `Hausse : Donnée manquante (deux prix du même jour, ${fr(current.date)} : ${reference.source} et ${current.source}).`
          : `Prix de référence = ${insideRef ? "premier prix connu dans la fenêtre" : `dernier prix connu au ${fr(input.windowStart)}`} (${fr(reference.date)}, ${reference.source}) ; dernier prix (${fr(current.date)}, ${current.source}) ; hausse = (dernier prix − prix de référence) ÷ prix de référence × 100.`;
  return { reference, current, pct, currentInWindow, referenceInsideWindow: insideRef, method };
}

/** Alerte de hausse : hausse strictement supérieure au seuil et P1 daté dans la fenêtre. */
export const isRiseAlert = (m: RiseMeasure, thresholdPct: DecimalInput) =>
  m.currentInWindow && isPriceRise(m.pct, thresholdPct);

/** Prix stable ou en baisse, connu : son impact annuel n'est pas une « donnée manquante », il n'y en a pas (C03-350). */
export const hasNoRise = (m: Pick<RiseMeasure, "pct">) => m.pct !== null && m.pct.lte(0);

export const ANNUAL_IMPACT_DISCLAIMER =
  "Estimation de gestion, pas un résultat comptable (Pennylane reste la comptabilité officielle).";
const SHORT_HISTORY = "Moins de 12 mois d'historique : quantité non extrapolée.";

/**
 * Impact annuel d'une hausse (FIN-PURCH-005) : (P1 − P0) × Q12, Q12 = quantité nette achetée sur les 365 derniers jours
 * (unité de stock). « À volume constant ». Figure estimée, jamais un résultat comptable. Donnée manquante si Q12 = 0,
 * hausse inconnue ou pas de hausse (aucun « gain » présenté).
 */
export function annualRiseImpact(input: {
  reference: string | null;
  current: string | null;
  quantity12m: DecimalInput;
  unit: string;
  firstPurchaseDate: string | null;
  today: string;
  isDemo: boolean;
  computedAt?: string;
  key?: string;
}): Figure {
  const period: Period = { from: addDays(input.today, -364), to: input.today };
  const q = toDecimal(input.quantity12m, "quantité 12 mois");
  const base = {
    key: input.key ?? "purchases.annual_rise_impact",
    label: "Impact annuel de la hausse (à volume constant)",
    unit: "EUR" as const,
    period,
    sources: ["Factures d'achat, réceptions et mercuriales — module ALTAIR Achats"],
    lastSyncAt: null,
    computedAt: input.computedAt ?? new Date().toISOString(),
    validation: "not_validated" as const,
    evidence: [],
    isDemo: input.isDemo,
  };
  const qty = q.toDecimalPlaces(4, D.ROUND_HALF_UP).toString().replace(".", ",");
  const missing = (why: string): Figure => ({
    ...base,
    value: null,
    status: "missing",
    reliability: "none",
    formula: "(dernier prix − prix de référence) × quantité nette achetée sur 12 mois",
    warnings: [why, ANNUAL_IMPACT_DISCLAIMER],
  });
  if (input.reference === null || input.current === null)
    return missing("Hausse inconnue : aucun prix de référence ou aucun prix courant.");
  const p0 = toDecimal(input.reference, "P0"),
    p1 = toDecimal(input.current, "P1");
  if (p0.isZero()) return missing("Hausse inconnue : prix de référence nul.");
  if (!p1.gt(p0)) return missing("Pas de hausse : aucun impact présenté.");
  if (q.lte(0)) return missing("Aucune quantité achetée sur les 12 derniers mois.");
  const value = Money.of(p1.minus(p0).times(q)).round();
  const long = input.firstPurchaseDate !== null && input.firstPurchaseDate <= addDays(input.today, -365);
  return {
    ...base,
    value: value.toFixed(),
    status: "estimated",
    reliability: long ? "high" : "medium",
    formula: `(dernier prix − prix de référence) × quantité achetée = (${p1.toString().replace(".", ",")} − ${p0.toString().replace(".", ",")}) € HT × ${qty} ${input.unit} achetés du ${fr(period.from)} au ${fr(period.to)}`,
    warnings: [...(long ? [] : [SHORT_HISTORY]), "À volume constant.", ANNUAL_IMPACT_DISCLAIMER],
  };
}
