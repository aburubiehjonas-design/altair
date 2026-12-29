import { formatDiffere } from "@/lib/format/format-differe";
import type { Period } from "@/lib/finance/data-status";
import { assertPeriod, daysInPeriod } from "@/lib/finance/period";
import { isCalendarDay } from "@/lib/format/date-heure";

const PARIS_DAY = formatDiffere("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function todayParis(now = new Date()): string {
  return PARIS_DAY.format(now);
}

/** Premier des 30 derniers jours, aujourd'hui compris. */
const ilYA29Jours = (today: string) =>
  new Date(Date.parse(`${today}T12:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);

export const MAX_PERIOD_DAYS = 366 * 3;

/**
 * Période par défaut des écrans de comparaison (accueil, groupe ; UX-002) : jours CLOS seulement. Du 1er à hier ;
 * les 5 premiers jours du mois, le mois précédent entier (un ou deux jours entamés ne se comparent pas à un mois plein).
 */
export function closedDaysPeriod(today: string): Period {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  if (d <= 5) {
    const py = m === 1 ? y - 1 : y,
      pm = m === 1 ? 12 : m - 1;
    const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const mm = String(pm).padStart(2, "0");
    return { from: `${py}-${mm}-01`, to: `${py}-${mm}-${String(last).padStart(2, "0")}` };
  }
  return { from: `${today.slice(0, 8)}01`, to: `${today.slice(0, 8)}${String(d - 1).padStart(2, "0")}` };
}

/**
 * Mois en cours arrêté à hier (C19-319) : la journée d'aujourd'hui a déjà ses salaires et son loyer, pas encore ses ventes.
 * Le 1er du mois, aujourd'hui seulement. null : mois terminé ou à venir.
 */
export function monthToYesterday(month: Period, today: string): Period | null {
  if (today < month.from || today > month.to) return null;
  const day = Math.max(1, Number(today.slice(8, 10)) - 1);
  return { from: month.from, to: `${today.slice(0, 8)}${String(day).padStart(2, "0")}` };
}

/**
 * Lit e/from/to depuis l'URL avec valeurs par défaut sûres : mois en cours jusqu'à aujourd'hui, ou jours clos seulement
 * (`closedDays`, écrans qui comparent des périodes). `salesDays` (listes de ventes, C19-387) : aujourd'hui compris, sauf le 1er
 * du mois, où la page s'ouvrait vide ; elle montre alors le mois qui vient de finir. `trenteJours` (registres HACCP, tour 172) :
 * les 30 derniers jours, comme la pastille « 30 jours » ; le 1er janvier, l'Historique ne montrait rien de la veille.
 */
export function parseScope(
  sp: Record<string, string | string[] | undefined>,
  establishmentIds: string[],
  opts: { closedDays?: boolean; salesDays?: boolean; trenteJours?: boolean; today?: string } = {},
): { selection: string; period: Period; error: string | null; defaulted: boolean } {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";
  const today = opts.today ?? todayParis();
  const jourClos = opts.closedDays || (opts.salesDays && today.endsWith("-01"));
  const def: Period = jourClos
    ? closedDaysPeriod(today)
    : { from: opts.trenteJours ? ilYA29Jours(today) : `${today.slice(0, 8)}01`, to: today };
  const defaulted = !one("from") && !one("to");
  // Une seule borne dans l'adresse : l'autre est complétée sans la règle des jours clos (du 1er du mois de « to », ou jusqu'à aujourd'hui).
  const from = one("from"),
    to = one("to");
  let period: Period = defaulted ? def : { from: from || `${to.slice(0, 8)}01`, to: to || today };
  let error: string | null = null;
  try {
    assertPeriod(period);
    // « 9999-12-31 » est une date bien écrite que les services refusent : période par défaut, pas une page en erreur.
    if (!isCalendarDay(period.from) || !isCalendarDay(period.to)) throw new Error("Année hors limites");
    if (daysInPeriod(period) > MAX_PERIOD_DAYS) throw new Error("Période limitée à 3 ans.");
  } catch (e) {
    error = `Période invalide : ${(e as Error).message.replace(/\.$/, "")}. Période par défaut appliquée.`;
    period = def;
  }
  const raw = one("e");
  const fallback = establishmentIds.length > 1 ? "all" : (establishmentIds[0] ?? "all");
  const selection = raw === "all" || establishmentIds.includes(raw) ? raw : fallback;
  return { selection, period, error, defaulted };
}
