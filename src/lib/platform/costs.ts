/**
 * Coûts d'ALTAIR (audit 360° chantier 14, C14-020) : calculs purs, avec `Money` (jamais de flottant). Un coût annuel est
 * réparti en douze ; un mois commencé ou fini en cours de route compte pour ses jours, pour qu'un changement de prix ne soit pas
 * compté deux fois.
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

/** En cours ce jour-là. */
export const activeOn = (c: Pick<Cost, "startedOn" | "endedOn">, day: string): boolean =>
  c.startedOn <= day && (c.endedOn === null || c.endedOn >= day);

/** Prochain paiement d'un coût annuel, à l'anniversaire de son début ; null s'il est mensuel ou s'arrête avant (C14-220). */
export function nextRenewal(c: Pick<Cost, "period" | "startedOn" | "endedOn">, today: string): string | null {
  if (c.period !== "an") return null;
  const [y, m, d] = c.startedOn.split("-").map(Number) as [number, number, number];
  const on = (year: number) => {
    // Payé un 29 février : le 28 les autres années.
    const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
    return `${year}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
  };
  let year = Math.max(y, Number(today.slice(0, 4)));
  if (year > y && on(year) < today) year += 1;
  if (year === y) year = c.startedOn >= today ? y : y + 1;
  const day = on(year);
  return c.endedOn !== null && c.endedOn < day ? null : day;
}

/**
 * Part d'un mois « AAAA-MM » : le mois entier, ou les seuls jours où le coût est en cours. Un prix changé le 15 (ancienne ligne
 * arrêtée le 14, nouvelle au 15) comptait deux mois entiers (C14-062).
 */
export function costInMonth(c: Cost, month: string): Money {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const from = c.startedOn.slice(0, 7) === month ? Number(c.startedOn.slice(8, 10)) : 1;
  const to = c.endedOn?.slice(0, 7) === month ? Number(c.endedOn.slice(8, 10)) : days;
  const n = Math.max(0, to - from + 1);
  return n === days ? monthlyCost(c) : monthlyCost(c).mul(n).div(days);
}

/** Coût d'un mois entier au rythme d'un jour donné ; null si rien n'est en cours. */
export function monthlyRate(costs: readonly Cost[], day: string): Money | null {
  const active = costs.filter((c) => activeOn(c, day));
  return active.length ? Money.sum(active.map(monthlyCost)) : null;
}

/** Total d'un mois ; null quand aucun coût n'est enregistré pour ce mois (« Donnée manquante », jamais 0 €). */
export function monthTotal(costs: readonly Cost[], month: string): Money | null {
  const active = costs.filter((c) => activeInMonth(c, month));
  return active.length ? Money.sum(active.map((c) => costInMonth(c, month))) : null;
}

/** Coût par restaurant ouvert ; null sans coût connu ou sans restaurant. */
export const costPerRestaurant = (total: Money | null, restaurants: number): Money | null =>
  total && restaurants > 0 ? total.div(restaurants) : null;

/** Coût réel mais inférieur au centime : « 0,00 € » laissait croire qu'un restaurant ne coûte rien. */
export const underOneCent = (m: Money): boolean => !m.isNegative() && !m.isZero() && m.round().isZero();

/**
 * Restaurants abonnés qu'il faut pour payer les coûts d'un mois : coût TTC ÷ abonnement hors taxes, arrondi au-dessus. La TVA
 * encaissée n'est pas un revenu ; celle des coûts n'est pas déduite, le chiffre est donc prudent. null sans coût connu.
 */
export function restaurantsToCover(cost: Money | null, monthlyHt: Money): number | null {
  const price = monthlyHt.toMinor();
  return cost && price > 0n ? Number((cost.toMinor() + price - 1n) / price) : null;
}

export type MonthBalance = { month: string; received: Money; cost: Money | null; left: Money | null };
/** Argent reçu et dépensé, mois par mois, TTC. Coût inconnu : ce qui reste l'est aussi, jamais « tout est gagné ». */
export const monthBalances = (
  costs: readonly { month: string; total: Money | null }[],
  received: readonly { month: string; receivedTtc: number }[],
): MonthBalance[] =>
  costs.map(({ month, total }) => {
    const got = Money.fromMinor(received.find((r) => r.month === month)?.receivedTtc ?? 0);
    return { month, received: got, cost: total, left: total && got.sub(total) };
  });
