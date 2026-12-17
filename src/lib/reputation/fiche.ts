/**
 * Onglet Marketing › Google › Ma fiche (v0.293) : calculs purs, sans base.
 * - Avis reçus ce mois-ci face au mois dernier (et au même jour du mois dernier).
 * - Avis 5 ★ encore nécessaires pour que la note affichée par Google passe au dixième suivant (estimation), et ce même
 *   compteur au 1er du mois, pour voir s'il baisse ou remonte.
 * Ce ne sont pas des montants : les notes restent des nombres JavaScript, arrondis à l'affichage.
 */

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
};
export const prevMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 2, 1)).toISOString().slice(0, 7);
};

export interface MonthCompare {
  month: string;
  current: number;
  previous: number;
  previousSameDay: number;
  ratio: number | null;
  ahead: number;
}

/** Avis reçus du 1er à aujourd'hui, le mois dernier entier, et le mois dernier jusqu'au même jour (pour comparer à rythme égal). */
export function monthCompare(days: readonly string[], today: string): MonthCompare {
  const month = today.slice(0, 7),
    prev = prevMonth(month);
  const day = Math.min(Number(today.slice(8, 10)), lastDay(prev));
  const sameDay = `${prev}-${String(day).padStart(2, "0")}`;
  let current = 0,
    previous = 0,
    previousSameDay = 0;
  for (const d of days) {
    if (d.startsWith(month) && d <= today) current++;
    else if (d.startsWith(prev)) {
      previous++;
      if (d <= sameDay) previousSameDay++;
    }
  }
  return {
    month,
    current,
    previous,
    previousSameDay,
    ratio: previous ? current / previous : null,
    ahead: current - previousSameDay,
  };
}

export interface NextRating {
  shown: number;
  next: number;
  needed: number;
}

/** Note telle que Google l'affiche : un chiffre après la virgule, arrondi au plus proche. */
export const shownRating = (average: number) => Math.round(average * 10 + 1e-9) / 10;

/**
 * Avis 5 ★ nécessaires pour que la note affichée passe au dixième suivant, si aucun autre avis n'arrive :
 * plus petit n tel que (somme + 5n) / (total + n) ≥ palier − 0,05. `null` à 5,0 ou sans avis.
 */
export function nextRating(average: number, total: number): NextRating | null {
  if (!(total > 0) || !(average > 0)) return null;
  const shown = shownRating(average);
  if (shown >= 5) return null;
  const next = Math.round(shown * 10 + 1) / 10;
  const target = next - 0.05;
  if (target >= 5) return null;
  const sum = average * total;
  const needed = Math.max(0, Math.ceil((target * total - sum) / (5 - target) - 1e-9));
  return { shown, next, needed };
}

export interface RatingCounter extends NextRating {
  atMonthStart: number | null;
  change: number | null;
  monthsAtPace: number | null;
  fivePerMonth: number;
}

/**
 * Compteur « vers la note suivante » et son évolution depuis le 1er du mois : la note au 1er est retrouvée en retirant les
 * avis du mois (qu'ALTAIR a lus) du total de Google. `monthRatings` : notes reçues ce mois-ci ; `fiveLast30` : avis 5 ★
 * des 30 derniers jours (rythme pour l'estimation de durée).
 */
export function ratingCounter(
  average: number,
  total: number,
  monthRatings: readonly number[],
  fiveLast30: number,
): RatingCounter | null {
  const now = nextRating(average, total);
  if (!now) return null;
  const n0 = total - monthRatings.length;
  const s0 = average * total - monthRatings.reduce((a, r) => a + r, 0);
  let atMonthStart: number | null = null;
  if (n0 > 0) {
    const target = now.next - 0.05;
    atMonthStart = Math.max(0, Math.ceil((target * n0 - s0) / (5 - target) - 1e-9));
  }
  return {
    ...now,
    atMonthStart,
    change: atMonthStart === null ? null : now.needed - atMonthStart,
    fivePerMonth: fiveLast30,
    monthsAtPace: fiveLast30 > 0 ? Math.max(1, Math.round(now.needed / fiveLast30)) : null,
  };
}

/** Répartition des notes de 5 à 1 étoile, avec la part de chacune (en %). */
export function starSplit(ratings: readonly number[]) {
  const n = ratings.length;
  return [5, 4, 3, 2, 1].map((s) => {
    const c = ratings.filter((r) => r === s).length;
    return { stars: s, count: c, pct: n ? Math.round((c * 100) / n) : 0 };
  });
}

/** Évolution en % (arrondie), ou null sans période de comparaison. */
export const trendPct = (now: number, before: number) =>
  before > 0 ? Math.round(((now - before) * 100) / before) : null;

export interface FicheTodo {
  done: boolean;
  label: string;
}

/** Ce qui manque pour une fiche complète (score sur les points connus seulement). */
export function ficheCompleteness(items: readonly FicheTodo[]): {
  pct: number | null;
  todo: FicheTodo[];
  done: FicheTodo[];
} {
  if (!items.length) return { pct: null, todo: [], done: [] };
  const done = items.filter((i) => i.done);
  return { pct: Math.round((done.length * 100) / items.length), todo: items.filter((i) => !i.done), done };
}

export { addDays as addDaysIso };
