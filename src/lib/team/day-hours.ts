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
  /**
   * Journée en partie validée (un service validé, l'autre non) : le total n'est pas « rapproché » ; à finir de valider
   * (audit ChatGPT PEO-10, v0.565).
   */
  partial: boolean;
}

export function chooseDayMinutes(
  shifts: readonly DayShift[],
  events: readonly DayClockEvent[],
  opts: { plannedFallback: "any" | "published"; published?: boolean },
): DayHours {
  const planned = shifts.reduce((t, s) => t + plannedMinutes(s), 0);
  const pendingClock = events.filter((e) => e.status === "a_valider").length;
  const validated = shifts.filter((s) => s.validatedAt);
  const partial = validated.length > 0 && validated.length < shifts.length;
  const out: DayHours = { minutes: 0, method: null, plannedMin: planned, pendingClock, draftMinutes: 0, partial };
  if (shifts.length && validated.length === shifts.length) {
    out.minutes = shifts.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
    out.method = "validated";
    return out;
  }
  // Les pointages couvrent toute la journée (tous les services) : ils passent avant un mélange validé + prévu.
  const ok = events.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at }));
  const clocked = ok.length ? workedMinutes(buildSessions(ok).sessions) : null;
  if (clocked !== null && clocked > 0) return { ...out, minutes: clocked, method: "clock" };
  if (planned > 0) {
    if (opts.plannedFallback === "any" || opts.published) {
      // Sans pointage : les services déjà validés gardent leurs heures réelles, les autres leurs heures prévues.
      const rest = shifts.filter((s) => !s.validatedAt).reduce((t, s) => t + plannedMinutes(s), 0);
      const real = validated.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
      return { ...out, minutes: real + rest, method: "planning" };
    }
    out.draftMinutes = planned;
  }
  return out;
}
