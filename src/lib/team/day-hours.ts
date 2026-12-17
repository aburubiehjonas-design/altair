/**
 * Heures retenues pour un salarié, un établissement et un jour (règle partagée par la préparation de paie et la
 * masse salariale estimée, FIN-PAYROLL-001) :
 * 1. shifts du jour tous validés : heures réelles saisies (`realWorkedMinutes`) ;
 * 2. sinon pointages « ok » (sessions reconstituées) ; les pointages « à valider » sont ignorés et comptés ;
 * 3. sinon heures planifiées : toujours pour la préparation de paie (`plannedFallback: "any"`), seulement si la semaine
 *    est publiée pour la masse salariale (`"published"`) ; une semaine en brouillon n'est pas comptée (heures signalées).
 * Fonction pure : aucune lecture en base, aucun montant.
 */
import { buildSessions, plannedMinutes, workedMinutes, type ClockKind } from "./clock";
import { realWorkedMinutes } from "./planning";

export type HoursMethod = "validated" | "clock" | "planning";

export interface DayShift {
  startTime: string;
  endTime: string;
  breakMinutes: number;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  noShow: boolean;
  validatedAt: Date | null;
}
export interface DayClockEvent {
  kind: string;
  at: Date;
  status: string;
}

export interface DayHours {
  /** Minutes retenues (0 si rien). */
  minutes: number;
  /** Méthode retenue ; null si aucune heure. Une journée validée « non venu » donne `validated` et 0 minute. */
  method: HoursMethod | null;
  /** Minutes planifiées du jour (publiées ou non). */
  plannedMin: number;
  /** Pointages « à valider » du jour (ignorés). */
  pendingClock: number;
  /** Minutes planifiées non comptées parce que la semaine n'est pas publiée. */
  draftMinutes: number;
}

export function chooseDayMinutes(
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  opts: { plannedFallback: "any" | "published"; published?: boolean },
): DayHours {
  const planned = shifts.reduce((t, s) => t + plannedMinutes(s), 0);
  const pendingClock = events.filter((e) => e.status === "a_valider").length;
  const out: DayHours = { minutes: 0, method: null, plannedMin: planned, pendingClock, draftMinutes: 0 };
  if (shifts.length && shifts.every((s) => s.validatedAt)) {
    out.minutes = shifts.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
    out.method = "validated";
    return out;
  }
  const ok = events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at }));
  const clocked = ok.length ? workedMinutes(buildSessions(ok).sessions) : null;
  if (clocked !== null && clocked > 0) return { ...out, minutes: clocked, method: "clock" };
  if (planned > 0) {
    if (opts.plannedFallback === "any" || opts.published) return { ...out, minutes: planned, method: "planning" };
    out.draftMinutes = planned;
  }
  return out;
}
