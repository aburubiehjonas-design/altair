import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";

/**
 * Note automatique d'un fournisseur (v0.162), sans aucune saisie : calculée à partir de ce qu'ALTAIR voit déjà.
 * - Ponctualité : commandes reçues au plus tard à la date prévue (une commande envoyée et dépassée compte en retard) ;
 * - Conformité : lignes reçues complètes (au-delà de la tolérance de réception) et sans hausse de prix à la livraison ;
 * - Stabilité des prix : produits achetés au moins deux fois sans hausse au-delà du seuil d'alerte sur la période ;
 * - Litiges : demandes d'avoir rapportées au nombre de commandes reçues.
 * Pondération 35 / 35 / 20 / 10, recalculée sur les seuls critères mesurables. Note sur 5, au dixième.
 */
export const SUPPLIER_SCORE_WEIGHTS = { punctuality: 35, conformity: 35, prices: 20, disputes: 10 } as const;
export type SupplierCriterion = keyof typeof SUPPLIER_SCORE_WEIGHTS;
export const SUPPLIER_CRITERION_LABEL: Record<SupplierCriterion, string> = {
  punctuality: "Ponctualité",
  conformity: "Conformité des livraisons",
  prices: "Stabilité des prix",
  disputes: "Litiges (avoirs)",
};
/** En dessous de ce nombre de commandes reçues, la note reste indicative. */
export const SUPPLIER_SCORE_MIN_ORDERS = 5;

export interface ScoreOrder {
  expectedDate: string;
  receivedDate: string | null;
  status: string;
}
export interface ScoreLine {
  quantity: string;
  receivedQuantity: string | null;
  unitPriceHt: string;
  receivedUnitPriceHt: string | null;
  /** Tolérance de l'établissement livré, si elle n'est pas celle de l'organisation (CMD-357). */
  tolerancePct?: string;
}
export interface ScorePrice {
  first: string;
  last: string;
  /** Seuil de hausse de l'établissement acheteur, si ce n'est pas celui de l'organisation (CMD-357). */
  riseThresholdPct?: string;
}
export interface CriterionResult {
  rate: D | null;
  good: number;
  total: number;
  detail: string;
}
export interface SupplierScore {
  criteria: Record<SupplierCriterion, CriterionResult>;
  /** Note sur 5 (une décimale) ou null si aucun critère n'est mesurable. */
  score: D | null;
  reliability: "high" | "low" | "none";
  receivedOrders: number;
}

/** « 5 % », ou « 2 % à 5 % » quand les établissements n'ont pas le même réglage. */
function pctRange(values: readonly string[], fallback: string): string {
  const v = [...new Set(values.map((x) => new D(x).toString()))].sort((a, b) => new D(a).comparedTo(b));
  if (!v.length) v.push(new D(fallback).toString());
  const text = (x: string) => `${x.replace(".", ",")} %`;
  return v.length === 1 ? text(v[0]!) : `${text(v[0]!)} à ${text(v.at(-1)!)}, selon l'établissement`;
}

const rate = (good: number, total: number) => (total ? new D(good).div(total) : null);

export function scoreSupplier(input: {
  orders: readonly ScoreOrder[];
  lines: readonly ScoreLine[];
  prices: readonly ScorePrice[];
  disputes: number;
  today: string;
  tolerancePct: string;
  riseThresholdPct: string;
}): SupplierScore {
  const received = input.orders.filter((o) => o.status === "received" && o.receivedDate);
  const overdue = input.orders.filter(
    (o) => (o.status === "sent" || o.status === "confirmed") && o.expectedDate < input.today,
  );
  const onTime = received.filter((o) => o.receivedDate! <= o.expectedDate).length;
  const pTotal = received.length + overdue.length;

  const toleranceOf = (l: ScoreLine) => l.tolerancePct ?? input.tolerancePct;
  const counted = input.lines.filter((l) => l.receivedQuantity !== null);
  const conform = counted.filter((l) => {
    const tol = new D(1).minus(new D(toleranceOf(l)).div(100));
    const okQty = new D(l.receivedQuantity!).gte(new D(l.quantity).times(tol));
    // Commandé à 0 € = commandé sans prix : le prix livré ne s'écarte de rien (C03-290).
    const okPrice =
      l.receivedUnitPriceHt === null ||
      new D(l.unitPriceHt).isZero() ||
      new D(l.receivedUnitPriceHt).lte(l.unitPriceHt);
    return okQty && okPrice;
  }).length;

  const thresholdOf = (p: ScorePrice) => p.riseThresholdPct ?? input.riseThresholdPct;
  const stable = input.prices.filter((p) => {
    const first = new D(p.first);
    return first.isZero() || new D(p.last).minus(first).div(first).times(100).lte(thresholdOf(p));
  }).length;

  const disputesTotal = received.length;
  const disputesGood = Math.max(0, disputesTotal - input.disputes);

  const criteria: Record<SupplierCriterion, CriterionResult> = {
    punctuality: {
      rate: rate(onTime, pTotal),
      good: onTime,
      total: pTotal,
      detail: `${pluriel(onTime, "livraison")} à l'heure sur ${pTotal}${overdue.length ? ` (dont ${pluriel(overdue.length, "commande attendue et pas encore reçue", "commandes attendues et pas encore reçues")})` : ""}`,
    },
    conformity: {
      rate: rate(conform, counted.length),
      good: conform,
      total: counted.length,
      detail: `${pluriel(conform, "ligne conforme")} sur ${pluriel(counted.length, "reçue")} (quantité dans la tolérance de ${pctRange(counted.map(toleranceOf), input.tolerancePct)}, prix non relevé)`,
    },
    prices: {
      rate: rate(stable, input.prices.length),
      good: stable,
      total: input.prices.length,
      detail: !input.prices.length
        ? "Aucun produit acheté au moins deux fois : rien à comparer"
        : `${pluriel(stable, "produit")} sans hausse de plus de ${pctRange(input.prices.map(thresholdOf), input.riseThresholdPct)} sur ${pluriel(input.prices.length, "acheté")} au moins deux fois`,
    },
    disputes: {
      rate: disputesTotal ? rate(disputesGood, disputesTotal) : null,
      good: disputesGood,
      total: disputesTotal,
      detail: `${pluriel(input.disputes, "demande")} d'avoir pour ${pluriel(disputesTotal, "commande reçue")}`,
    },
  };
  let weight = new D(0),
    sum = new D(0);
  for (const k of Object.keys(SUPPLIER_SCORE_WEIGHTS) as SupplierCriterion[]) {
    const r = criteria[k].rate;
    if (!r) continue;
    weight = weight.plus(SUPPLIER_SCORE_WEIGHTS[k]);
    sum = sum.plus(r.times(SUPPLIER_SCORE_WEIGHTS[k]));
  }
  const score = weight.isZero() ? null : sum.div(weight).times(5).toDecimalPlaces(1, D.ROUND_HALF_UP);
  return {
    criteria,
    score,
    reliability: score === null ? "none" : received.length >= SUPPLIER_SCORE_MIN_ORDERS ? "high" : "low",
    receivedOrders: received.length,
  };
}
