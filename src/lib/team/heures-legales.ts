/**
 * Durées maximales et repos vérifiés sur les heures FAITES (validées ou pointées), et plus seulement sur le planning
 * (audit 360°, C02-210) : une semaine prévue à 45 h et faite à 52 h ne donnait aucune alerte. Mêmes limites que
 * `checkEmployeeWeek`. Simple contrôle à la fin de mois : aucune heure n'est changée ni bloquée.
 * Fonctions pures : aucune lecture en base, aucun montant.
 */
import { buildSessions, type ClockKind } from "./clock";
import { startsNextDay, type DayClockEvent, type DayHours, type DayShift } from "./day-hours";
import { addDays, legalLimits, mondayOf, shiftInstants } from "./planning";

export interface DoneDay {
  date: string;
  minutes: number;
  /** Première arrivée et dernier départ réels ; null quand l'un des deux n'est pas connu. */
  bounds: { start: Date; end: Date } | null;
  /** Statut ce jour-là : un dirigeant n'est pas salarié, un forfait en jours n'a que les repos (L3121-62). */
  regime: WorkRegime;
}
export type WorkRegime = "heures" | "jours" | "dirigeant";

/** Régime de durée du travail d'un contrat (null : aucun contrat, règles générales). */
export const workRegime = (c: { kind: string; timeMeasure?: string | null } | null | undefined): WorkRegime =>
  c?.kind === "dirigeant" ? "dirigeant" : c?.timeMeasure === "jours" ? "jours" : "heures";

export interface LegalOver {
  kind: "jour" | "semaine" | "repos";
  /** Jour concerné ; lundi pour une semaine ; jour de la reprise pour un repos. */
  date: string;
  minutes: number;
  limit: number;
}

/** Première arrivée et dernier départ d'une journée faite, avec la même source que ses heures. */
export function doneBounds(
  day: string,
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  method: DayHours["method"],
): DoneDay["bounds"] {
  let ranges: { start: Date; end: Date | null }[] = [];
  if (method === "validated")
    ranges = shifts
      .filter((s) => !s.noShow)
      .map((s) =>
        shiftInstants(startsNextDay(s) ? addDays(day, 1) : day, s.actualStart ?? s.startTime, s.actualEnd ?? s.endTime),
      );
  else if (method === "clock")
    ranges = buildSessions(
      events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at })),
    ).sessions;
  return mergeBounds(ranges);
}

/** Bornes de plusieurs services (ou de plusieurs restaurants) d'une même journée ; une fin inconnue rend le tout inconnu. */
export function mergeBounds(ranges: readonly { start: Date; end: Date | null }[]): DoneDay["bounds"] {
  let start = Infinity,
    end = -Infinity;
  for (const r of ranges) {
    if (!r.end) return null;
    start = Math.min(start, r.start.getTime());
    end = Math.max(end, r.end.getTime());
  }
  return ranges.length ? { start: new Date(start), end: new Date(end) } : null;
}

/**
 * Journées, semaines et repos hors limites. Une semaine en partie faite compte ses seules heures faites. `eve` : la veille du
 * premier jour, déjà comptée le mois d'avant ; elle sert seulement au repos avant la première reprise (C02-216).
 */
export function legalOvers(
  team: string,
  birthDate: string | null,
  days: readonly DoneDay[],
  eve: DoneDay | null = null,
): LegalOver[] {
  const done = days
    .filter((d) => d.minutes > 0 && d.regime !== "dirigeant")
    .sort((a, b) => a.date.localeCompare(b.date));
  const out: LegalOver[] = [];
  const weeks = new Map<string, number>();
  for (const [i, d] of done.entries()) {
    const limits = legalLimits(team, birthDate, d.date);
    if (d.regime === "heures") {
      if (d.minutes > limits.day) out.push({ kind: "jour", date: d.date, minutes: d.minutes, limit: limits.day });
      const monday = mondayOf(d.date);
      weeks.set(monday, (weeks.get(monday) ?? 0) + d.minutes);
    }
    const before = done[i - 1] ?? (eve && eve.minutes > 0 ? eve : null);
    if (!before?.bounds || !d.bounds) continue;
    const rest = Math.floor((d.bounds.start.getTime() - before.bounds.end.getTime()) / 60_000);
    if (rest >= 0 && rest < limits.rest) out.push({ kind: "repos", date: d.date, minutes: rest, limit: limits.rest });
  }
  for (const [monday, minutes] of weeks) {
    const limit = legalLimits(team, birthDate, monday).week;
    if (minutes > limit) out.push({ kind: "semaine", date: monday, minutes, limit });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}
