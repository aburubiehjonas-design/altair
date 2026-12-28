/**
 * Analyse de la clientèle (v0.110), calculée uniquement sur les réservations rattachées à une fiche client.
 * Fonctions pures : entiers seulement (les moyennes et pourcentages sont faits en décimal par les Figures).
 */
import { groupBy, memoize } from "@/lib/cache/memo";
import { INACTIVE_DAYS, daysBetween } from "@/lib/marketing/rules";

export const ANALYSIS_DAYS = 365;
/** Un client « habitué » a au moins ce nombre de visites honorées (même seuil que le segment de campagne). */
export const REGULAR_VISITS = 3;

export interface VisitRow {
  customerId: string;
  day: string;
  status: string;
  covers: number;
}

const HONORED = new Set(["arrivee", "terminee"]);

/** Jour ISO décalé de n jours (UTC, sans heure). */
export function shiftDay(iso: string, days: number): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Les 12 mois civils qui se terminent par le mois de `today` (AAAA-MM), du plus ancien au plus récent. */
export function lastMonths(today: string, n = 12): string[] {
  const y = Number(today.slice(0, 4)),
    m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

export interface CustomerStats {
  customerId: string;
  visits: number;
  visitsInWindow: number;
  firstVisit: string;
  lastVisit: string;
  coversInWindow: number;
}

export interface ClientAnalysis {
  window: { from: string; to: string };
  activeClients: number;
  newClients: number;
  /** Clients actifs revenus au moins deux fois dans la fenêtre. */
  returningClients: number;
  /** Nombre de visites de chaque client actif (pour la moyenne). */
  visitsPerActive: number[];
  /** Jours entre deux visites consécutives (clients venus au moins deux fois dans la fenêtre). */
  gapsDays: number[];
  honoredInWindow: number;
  noShowsInWindow: number;
  coversInWindow: number;
  /** Clients venus au moins 3 fois, toutes périodes confondues. */
  regulars: number;
  /** Habitués (≥ 3 visites) sans visite depuis plus de 90 jours, les plus récents d'abord. */
  atRisk: CustomerStats[];
  /** Meilleurs clients de la fenêtre (visites puis couverts). */
  top: CustomerStats[];
  monthly: { month: string; newClients: number; returningClients: number; visits: number }[];
}

/** Couverts honorés de la fenêtre, comme `analyzeClients(…).coversInWindow`, sans refaire toute l'analyse (C10-142). */
export function honoredCovers(rows: Iterable<Omit<VisitRow, "customerId">>, today: string): number {
  const from = shiftDay(today, -(ANALYSIS_DAYS - 1));
  let n = 0;
  for (const r of rows) if (r.day >= from && r.day <= today && HONORED.has(r.status)) n += r.covers;
  return n;
}

export function analyzeClients(
  rows: readonly VisitRow[],
  today: string,
  opts: { topN?: number; atRiskN?: number } = {},
): ClientAnalysis {
  const from = shiftDay(today, -(ANALYSIS_DAYS - 1));
  const past = rows.filter((r) => r.day <= today);
  const honored = past
    .filter((r) => HONORED.has(r.status))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const per = new Map<string, { days: string[]; coversInWindow: number }>();
  for (const r of honored) {
    const x = per.get(r.customerId) ?? { days: [], coversInWindow: 0 };
    x.days.push(r.day);
    if (r.day >= from) x.coversInWindow += r.covers;
    per.set(r.customerId, x);
  }
  const stats: CustomerStats[] = [...per.entries()].map(([customerId, x]) => ({
    customerId,
    visits: x.days.length,
    visitsInWindow: x.days.filter((d) => d >= from).length,
    firstVisit: x.days[0]!,
    lastVisit: x.days[x.days.length - 1]!,
    coversInWindow: x.coversInWindow,
  }));
  const active = stats.filter((s) => s.visitsInWindow > 0);
  // Un an de visites tient sur 365 dates : chacune lue une fois, plus deux par écart (C10-142).
  const rank = memoize((d: string) => daysBetween(today, d));
  const gapsDays: number[] = [];
  for (const [, x] of per) {
    const w = x.days.filter((d) => d >= from);
    for (let i = 1; i < w.length; i++) gapsDays.push(rank(w[i]!) - rank(w[i - 1]!));
  }
  const inWindow = past.filter((r) => r.day >= from);
  const months = lastMonths(today);
  const firstByCustomer = new Map(stats.map((s) => [s.customerId, s.firstVisit]));
  const byMonth = groupBy(honored, (r) => r.day.slice(0, 7));
  const monthly = months.map((month) => {
    const visits = byMonth.get(month) ?? [];
    const who = new Set(visits.map((r) => r.customerId));
    let n = 0;
    for (const id of who) if (firstByCustomer.get(id)!.startsWith(month)) n++;
    return { month, newClients: n, returningClients: who.size - n, visits: visits.length };
  });
  return {
    window: { from, to: today },
    activeClients: active.length,
    newClients: stats.filter((s) => s.firstVisit >= from).length,
    returningClients: active.filter((s) => s.visitsInWindow >= 2).length,
    visitsPerActive: active.map((s) => s.visitsInWindow),
    gapsDays,
    honoredInWindow: inWindow.filter((r) => HONORED.has(r.status)).length,
    noShowsInWindow: inWindow.filter((r) => r.status === "no_show").length,
    coversInWindow: active.reduce((a, s) => a + s.coversInWindow, 0),
    regulars: stats.filter((s) => s.visits >= REGULAR_VISITS).length,
    atRisk: stats
      .filter((s) => s.visits >= REGULAR_VISITS && daysBetween(s.lastVisit, today) > INACTIVE_DAYS)
      .sort((a, b) => b.lastVisit.localeCompare(a.lastVisit) || b.visits - a.visits)
      .slice(0, opts.atRiskN ?? 50),
    top: [...active]
      .sort(
        (a, b) =>
          b.visitsInWindow - a.visitsInWindow ||
          b.coversInWindow - a.coversInWindow ||
          a.customerId.localeCompare(b.customerId),
      )
      .slice(0, opts.topN ?? 20),
    monthly,
  };
}
