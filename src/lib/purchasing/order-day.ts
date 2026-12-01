/**
 * « Qui commander aujourd'hui ? » (v0.171) : jours de livraison, heure limite et délai de chaque fournisseur, et quantités
 * calculées depuis la consommation prévue (ventes prévues × fiches techniques), arrondies au colis.
 *
 * Règle FIN-PURCH-010 (FINANCIAL_RULES.md) :
 * - Livraison possible pour une commande passée le jour J (avant l'heure limite) : premier jour ≥ J + délai dont le jour de la
 *   semaine est un jour de livraison du fournisseur (tous les jours si aucun n'est coché).
 * - Aujourd'hui est le DERNIER jour pour une livraison si la commande passée demain arriverait plus tard : il faut commander
 *   aujourd'hui. Sinon, rien ne presse (la même livraison reste possible demain).
 * - Quantité à commander = consommation prévue d'aujourd'hui jusqu'à la livraison suivante (exclue) + stock minimum
 *   − stock actuel − quantités déjà en commande, arrondie au colis supérieur. Sans prévision : stock cible − stock − en commande.
 * Estimation de gestion : jamais une commande envoyée sans que la personne la relise.
 */
import { D, packsFor } from "@/lib/finance";

/** Jours ISO : 1 = lundi … 7 = dimanche. */
export const WEEKDAYS = [
  { n: 1, short: "Lun", label: "lundi" }, { n: 2, short: "Mar", label: "mardi" }, { n: 3, short: "Mer", label: "mercredi" },
  { n: 4, short: "Jeu", label: "jeudi" }, { n: 5, short: "Ven", label: "vendredi" }, { n: 6, short: "Sam", label: "samedi" }, { n: 7, short: "Dim", label: "dimanche" },
] as const;

export const dayAdd = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const isoWeekdayOf = (iso: string) => { const w = new Date(`${iso}T00:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
export const weekdayLabel = (iso: string) => WEEKDAYS[isoWeekdayOf(iso) - 1]!.label;

export interface SupplierRhythm {
  /** Jours de livraison ISO ; vide = livre tous les jours. */
  deliveryDays: readonly number[];
  /** Heure limite de commande « HH:MM » (null = pas d'heure limite connue). */
  cutoff: string | null;
  /** Délai de livraison en jours (null = 1 jour). */
  leadTimeDays: number | null;
}

/** Normalise une liste de jours (1-7, sans doublon, triée). */
export function normalizeDays(days: readonly (number | string)[] | null | undefined): number[] {
  return [...new Set((days ?? []).map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
}

/** Livraison obtenue par une commande passée le jour `orderDay` (avant l'heure limite). null si aucune dans les 21 jours. */
export function deliveryFor(orderDay: string, r: SupplierRhythm): string | null {
  const lead = Math.max(0, r.leadTimeDays ?? 1);
  const days = normalizeDays(r.deliveryDays);
  for (let i = lead; i <= lead + 21; i++) {
    const d = dayAdd(orderDay, i);
    if (!days.length || days.includes(isoWeekdayOf(d))) return d;
  }
  return null;
}

export type OrderDayStatus = "a_commander" | "heure_passee" | "pas_aujourdhui";
export interface OrderDayPlan {
  status: OrderDayStatus;
  /** Livraison visée si l'on commande aujourd'hui (ou au prochain jour utile si l'heure est passée). */
  delivery: string | null;
  /** Livraison suivante : les quantités couvrent jusqu'à ce jour (exclu). */
  nextDelivery: string | null;
  /** Prochain jour où il faudra commander (quand ce n'est pas aujourd'hui). */
  nextOrderDay: string | null;
  cutoff: string | null;
}

/** Dernier jour de commande pour la livraison `delivery` en partant de `from` (inclus) : le dernier J tel que deliveryFor(J) = delivery. */
function lastOrderDayFor(from: string, r: SupplierRhythm): { orderDay: string; delivery: string } | null {
  for (let i = 0; i <= 21; i++) {
    const day = dayAdd(from, i);
    const d = deliveryFor(day, r), dNext = deliveryFor(dayAdd(day, 1), r);
    if (d && dNext && d < dNext) return { orderDay: day, delivery: d };
  }
  return null;
}

/**
 * Plan du jour pour un fournisseur. `nowHHMM` : heure de Paris (« HH:MM »). Si l'heure limite est passée, la commande du jour
 * ne part plus : on regarde le prochain jour de commande.
 */
export function orderDayPlan(today: string, nowHHMM: string, r: SupplierRhythm): OrderDayPlan {
  const late = !!r.cutoff && nowHHMM >= r.cutoff;
  const firstUsable = late ? dayAdd(today, 1) : today;
  const due = lastOrderDayFor(firstUsable, r);
  if (!due) return { status: "pas_aujourdhui", delivery: null, nextDelivery: null, nextOrderDay: null, cutoff: r.cutoff };
  const following = lastOrderDayFor(dayAdd(due.orderDay, 1), r);
  if (due.orderDay === today) return { status: "a_commander", delivery: due.delivery, nextDelivery: following?.delivery ?? null, nextOrderDay: following?.orderDay ?? null, cutoff: r.cutoff };
  // Aujourd'hui était le dernier jour mais l'heure limite est passée : livraison manquée, la suivante arrive plus tard.
  const missed = late && (() => { const d = deliveryFor(today, r), d2 = deliveryFor(dayAdd(today, 1), r); return !!d && !!d2 && d < d2; })();
  return { status: missed ? "heure_passee" : "pas_aujourdhui", delivery: due.delivery, nextDelivery: following?.delivery ?? null, nextOrderDay: due.orderDay, cutoff: r.cutoff };
}

/** Jours couverts par la commande du jour : d'aujourd'hui à la livraison suivante (exclue). Au moins 1, au plus 21. */
export function coverageDays(today: string, plan: Pick<OrderDayPlan, "delivery" | "nextDelivery">): string[] {
  const end = plan.nextDelivery ?? (plan.delivery ? dayAdd(plan.delivery, 7) : dayAdd(today, 7));
  const out: string[] = [];
  for (let d = today; d < end && out.length < 21; d = dayAdd(d, 1)) out.push(d);
  return out.length ? out : [today];
}

export type NeedBasis = "prevision" | "stock_cible" | "aucune";
export interface ItemNeed {
  /** Colis (ou unités de stock sans conditionnement) à commander ; null = rien à proposer. */
  packs: D | null;
  /** Quantité nécessaire en unité de stock (avant arrondi au colis). */
  units: D | null;
  basis: NeedBasis;
  /** Stock inconnu (aucun inventaire validé) : la quantité ne déduit pas le stock, à vérifier. */
  stockUnknown: boolean;
}

/**
 * Quantité à commander pour un produit (FIN-PURCH-010). `consumption` : consommation prévue sur les jours couverts (null = pas
 * de fiche vendue qui l'utilise). La plus grande des deux bases (prévision, stock cible) l'emporte.
 */
export function itemNeed(input: { consumption: D | null; stock: D | null; incoming: D; minStock: D | null; targetStock: D | null; packSize: D | null }): ItemNeed {
  const stock = input.stock ?? new D(0);
  const fromForecast = input.consumption && input.consumption.gt(0)
    ? input.consumption.plus(input.minStock ?? 0).minus(stock).minus(input.incoming) : null;
  const fromTarget = input.targetStock && input.stock !== null ? input.targetStock.minus(stock).minus(input.incoming) : null;
  const candidates = [fromForecast && { v: fromForecast, b: "prevision" as const }, fromTarget && { v: fromTarget, b: "stock_cible" as const }].filter(Boolean) as { v: D; b: NeedBasis }[];
  if (!candidates.length) return { packs: null, units: null, basis: "aucune", stockUnknown: input.stock === null };
  const best = candidates.sort((a, b) => b.v.comparedTo(a.v))[0]!;
  if (best.v.lte(0)) return { packs: null, units: new D(0), basis: best.b, stockUnknown: input.stock === null };
  return { packs: packsFor(best.v, input.packSize), units: best.v, basis: best.b, stockUnknown: input.stock === null };
}

/**
 * Chiffre d'affaires attendu par jour de la semaine : moyenne des jours de même nom de la fenêtre qui ont eu des ventes.
 * Un jour de la semaine sans aucune vente sur la fenêtre (fermeture habituelle) compte pour 0.
 */
export function weekdayRevenue(history: readonly { date: string; amountHt: string }[]): Map<number, D> {
  const sums = new Map<number, { s: D; n: number }>();
  for (const h of history) {
    const w = isoWeekdayOf(h.date);
    const cur = sums.get(w) ?? { s: new D(0), n: 0 };
    cur.s = cur.s.plus(h.amountHt); cur.n += 1;
    sums.set(w, cur);
  }
  return new Map([...sums].map(([w, x]) => [w, x.n ? x.s.div(x.n) : new D(0)]));
}

/**
 * Consommation prévue d'un produit sur des jours donnés = consommation de la fenêtre ÷ CA de la fenêtre × CA attendu des jours
 * (jours fermés exclus). null si la fenêtre n'a pas de CA.
 */
export function forecastConsumption(windowConsumption: D, windowRevenue: D, days: readonly string[], byWeekday: ReadonlyMap<number, D>, closed: ReadonlySet<string>): D | null {
  if (windowRevenue.lte(0)) return null;
  const expected = days.filter((d) => !closed.has(d)).reduce((s, d) => s.plus(byWeekday.get(isoWeekdayOf(d)) ?? 0), new D(0));
  return windowConsumption.div(windowRevenue).times(expected).toDecimalPlaces(4);
}
