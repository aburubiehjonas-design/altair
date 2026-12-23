/**
 * Coûts d'ALTAIR (audit 360° chantier 14, C14-020) : calculs purs, avec `Money` (jamais de flottant). Un coût annuel est
 * réparti en douze ; un mois compte dès qu'un coût y est en cours au moins un jour.
 */
import { Money } from "@/lib/finance/money";

export const COST_CATEGORIES = [
  { code: "serveur", label: "Serveur et sauvegardes" },
  { code: "domaine", label: "Nom de domaine" },
  { code: "emails", label: "E-mails" },
  { code: "applications", label: "Applications (Apple, Google)" },
  { code: "ia", label: "Intelligence artificielle" },
  { code: "autre", label: "Autre" },
] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number]["code"];
export const COST_CATEGORY_CODES = COST_CATEGORIES.map((c) => c.code) as [CostCategory, ...CostCategory[]];
export const costCategoryLabel = (code: string) => COST_CATEGORIES.find((c) => c.code === code)?.label ?? "Autre";

export type Cost = { amount: string; period: string; startedOn: string; endedOn: string | null; category: string };

/** Coût ramené au mois. */
export const monthlyCost = (c: Pick<Cost, "amount" | "period">): Money =>
  c.period === "an" ? Money.of(c.amount).div(12) : Money.of(c.amount);

/** En cours pendant le mois « AAAA-MM » (les dates ISO se comparent comme du texte). */
export const activeInMonth = (c: Pick<Cost, "startedOn" | "endedOn">, month: string): boolean =>
  c.startedOn.slice(0, 7) <= month && (c.endedOn === null || c.endedOn.slice(0, 7) >= month);

/** Total d'un mois ; null quand aucun coût n'est enregistré pour ce mois (« Donnée manquante », jamais 0 €). */
export function monthTotal(costs: readonly Cost[], month: string): Money | null {
  const active = costs.filter((c) => activeInMonth(c, month));
  return active.length ? Money.sum(active.map(monthlyCost)) : null;
}

/** Coût par restaurant ouvert ; null sans coût connu ou sans restaurant. */
export const costPerRestaurant = (total: Money | null, restaurants: number): Money | null =>
  total && restaurants > 0 ? total.div(restaurants) : null;
