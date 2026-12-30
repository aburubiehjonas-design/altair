/**
 * Postes d'achat (v0.401) : chaque commande est rattachée au poste qui commande (cuisine, bar, salle, entretien),
 * avec un budget HT par semaine (lundi → dimanche, heure de Paris). Fonctions pures, sans base : jauge et règles partagées
 * entre l'écran Commander, le panier, l'appli COMMANDE et le service qui décide si une commande part ou attend une validation.
 */
import { Money } from "@/lib/finance";
import { sansAccent } from "@/lib/format/sans-accent";

export const COST_CENTERS = ["cuisine", "bar", "salle", "entretien"] as const;
export type CostCenter = (typeof COST_CENTERS)[number];
export const COST_CENTER_LABELS: Record<CostCenter, string> = {
  cuisine: "Cuisine",
  bar: "Bar",
  salle: "Salle",
  entretien: "Entretien",
};
export const isCostCenter = (v: unknown): v is CostCenter =>
  typeof v === "string" && (COST_CENTERS as readonly string[]).includes(v);

/** Seuil d'alerte de la jauge : orange à partir de 80 % du budget, rouge au-delà de 100 %. */
export const BUDGET_WARNING_PCT = 80;

// Mots entiers : « Veau », « Agneau » et « Vinaigres » contiennent « eau » et « vin » sans être des boissons (C03-118).
const BAR =
  /\b(boissons?|vins?|bieres?|spiritueux|alcools?|softs?|sodas?|sirops?|cafes?|thes?|infusions?|eaux?|jus|champagnes?|caves?|cavistes?|bar)\b/;
/** Des mots du bar qui parlent de cuisine : le fond de viande, la cave d'affinage, le poisson, l'ingrédient (C12-412). */
const PAS_LE_BAR =
  /\bjus (de |d.)?(viandes?|veau|volailles?|boeuf|agneau|canard|roti|cuisson|truffes?)\b|\bcaves? (a |d.|de )?(fromages?|affinage)\b|\bbars? (\(?poissons?\b|de ligne|entiers?|sauvages?|d.elevage)|\b(filets?|poissons?)\b.*\bbars?\b/;
const ENTRETIEN = /\b(hygiene|entretien|nettoyage|droguerie|lessives?|desinfect\w*|menagers?)\b/;
const SALLE =
  /\b(arts? de la table|vaisselle|linge|nappes?|serviettes?|bougies?|decorations?|salle|verrerie|couverts?)\b/;

/** Poste proposé pour une famille de produits (Boissons → bar, Hygiène et entretien → entretien…). Cuisine par défaut. */
export function costCenterForFamily(family: string | null | undefined): CostCenter {
  if (!family) return "cuisine";
  const f = sansAccent(family);
  if (ENTRETIEN.test(f)) return "entretien";
  if (BAR.test(f) && !PAS_LE_BAR.test(f)) return "bar";
  if (SALLE.test(f)) return "salle";
  return "cuisine";
}

/** Poste proposé pour un panier : celui qui pèse le plus (en euros HT) d'après les familles de ses produits. */
export function guessCostCenter(lines: readonly { family: string | null | undefined; amountHt: Money }[]): CostCenter {
  if (!lines.length) return "cuisine";
  const by = new Map<CostCenter, Money>();
  for (const l of lines) {
    const c = costCenterForFamily(l.family);
    by.set(c, (by.get(c) ?? Money.zero()).add(l.amountHt));
  }
  let best: CostCenter = "cuisine",
    max: Money | null = null;
  for (const c of COST_CENTERS) {
    const v = by.get(c);
    if (v && (!max || v.compare(max) > 0)) {
      best = c;
      max = v;
    }
  }
  return best;
}

/** Lundi et dimanche (AAAA-MM-JJ) de la semaine d'un jour donné (AAAA-MM-JJ). */
export function weekBounds(day: string): { monday: string; sunday: string } {
  const d = new Date(`${day}T12:00:00Z`);
  const iso = d.getUTCDay() || 7;
  const monday = new Date(d.getTime() - (iso - 1) * 86_400_000),
    sunday = new Date(monday.getTime() + 6 * 86_400_000);
  return { monday: monday.toISOString().slice(0, 10), sunday: sunday.toISOString().slice(0, 10) };
}

export type GaugeState = "sans_budget" | "ok" | "attention" | "depasse";
export interface BudgetGauge {
  /** Budget de la semaine, null = aucun budget réglé pour ce poste (pas de jauge, pas de validation). */
  budget: Money | null;
  /** Déjà engagé cette semaine : commandes envoyées, confirmées ou reçues (montant reçu si connu). */
  spent: Money;
  /** Commandes en attente de validation pour ce poste. */
  pending: Money;
  /** Ce qui est en cours d'ajout (panier). */
  adding: Money;
  /** Engagé + panier. */
  after: Money;
  /** Reste après le panier (négatif = dépassement). */
  left: Money | null;
  /** Remplissage en % (engagé + panier) / budget, arrondi à l'unité, plafonné à 999. */
  pct: number | null;
  state: GaugeState;
}

/** Jauge d'un poste : engagé de la semaine + panier comparé au budget. Les montants viennent du service (centimes exacts). */
export function budgetGauge(
  budget: Money | null,
  spent: Money,
  pending: Money,
  adding: Money = Money.zero(),
): BudgetGauge {
  const after = spent.add(adding);
  if (!budget || !budget.amount.gt(0))
    return { budget: null, spent, pending, adding, after, left: null, pct: null, state: "sans_budget" };
  const left = budget.sub(after);
  const pct = Math.min(999, Number(after.amount.div(budget.amount).times(100).toFixed(0)));
  const state: GaugeState = after.compare(budget) > 0 ? "depasse" : pct >= BUDGET_WARNING_PCT ? "attention" : "ok";
  return { budget, spent, pending, adding, after, left, pct, state };
}

/** Une commande doit-elle être validée ? Oui si le poste a un budget et que l'engagé de la semaine + cette commande le dépasse. */
export function needsApproval(budget: Money | null, spent: Money, order: Money): boolean {
  return !!budget && budget.amount.gt(0) && spent.add(order).compare(budget) > 0;
}
