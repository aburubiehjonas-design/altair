/**
 * Émargement (v0.176) : règles pures de la borne « shifts du jour » et du rapport d'émargement du responsable.
 * Minutes entières, aucune base de données, aucun montant.
 * Une journée de service va de 5 h à 5 h le lendemain : une heure avant 5 h compte après minuit (fermetures tardives).
 */
import { LATE_TOLERANCE_MINUTES, SERVICE_DAY_CUTOFF_HOUR, parisHHMM, type ClockKind, type ClockSession } from "./clock";

/** « HH:MM » → minutes depuis le début de la journée de service (avant 5 h : +24 h). */
export function serviceMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return (h < SERVICE_DAY_CUTOFF_HOUR ? h + 24 : h) * 60 + m;
}

/** Instant → minutes de la journée de service, à l'heure de Paris. */
export function instantMinutes(d: Date): number {
  return serviceMinutes(parisHHMM(d));
}

export type PlannedShift = { id: string; startTime: string; endTime: string; breakMinutes: number };

/** Début et fin d'un shift en minutes de journée de service (fin après minuit si besoin). */
export function shiftRange(s: Pick<PlannedShift, "startTime" | "endTime">): { start: number; end: number } {
  const start = serviceMinutes(s.startTime);
  let end = serviceMinutes(s.endTime);
  if (end <= start) end += 24 * 60;
  return { start, end };
}

/**
 * Rattache chaque période pointée (arrivée → départ) au shift prévu qui la recouvre le plus ;
 * sans recouvrement, au shift dont le début est le plus proche. Permet les journées en coupure (deux shifts).
 * Les périodes sans aucun shift ce jour-là restent dans `unassigned`.
 */
export function assignSessions(shifts: PlannedShift[], sessions: ClockSession[], now: Date): { byShift: Map<string, ClockSession[]>; unassigned: ClockSession[] } {
  const byShift = new Map<string, ClockSession[]>(shifts.map((s) => [s.id, []]));
  const unassigned: ClockSession[] = [];
  const nowMin = instantMinutes(now);
  for (const se of sessions) {
    if (!shifts.length) { unassigned.push(se); continue; }
    const a = instantMinutes(se.start);
    const b = se.end ? Math.max(a, instantMinutes(se.end)) : Math.max(a, nowMin);
    let best = shifts[0]!, bestOverlap = -1, bestGap = Infinity;
    for (const s of shifts) {
      const r = shiftRange(s);
      const overlap = Math.max(0, Math.min(b, r.end) - Math.max(a, r.start));
      const gap = Math.abs(a - r.start);
      if (overlap > bestOverlap || (overlap === bestOverlap && gap < bestGap)) { best = s; bestOverlap = overlap; bestGap = gap; }
    }
    byShift.get(best.id)!.push(se);
  }
  return { byShift, unassigned };
}

/** Statut d'une carte de la borne. */
export type KioskStatus = "a_venir" | "en_retard" | "en_cours" | "en_pause" | "termine" | "absent" | "sans_shift";
export const KIOSK_STATUS_LABEL: Record<KioskStatus, string> = {
  a_venir: "À venir", en_retard: "En retard", en_cours: "En cours", en_pause: "En pause", termine: "Terminé", absent: "Pas venu", sans_shift: "Sans shift prévu",
};

/**
 * Statut d'un salarié sur la borne, d'après ses shifts du jour, son dernier pointage et l'heure.
 * Après un départ, s'il reste un shift plus tard (coupure) encore sans pointage, le statut redevient « à venir » ou « en retard ».
 */
export function kioskStatus(input: { shifts: PlannedShift[]; last: { kind: ClockKind; at: Date } | null; now: Date }): KioskStatus {
  const { shifts, last, now } = input;
  if (last?.kind === "in" || last?.kind === "break_end") return "en_cours";
  if (last?.kind === "break_start") return "en_pause";
  const nowMin = instantMinutes(now);
  const ranges = shifts.map(shiftRange).sort((x, y) => x.start - y.start);
  const after = last ? instantMinutes(last.at) : -Infinity;
  if (!shifts.length) return last ? "termine" : "sans_shift";
  // Shifts pas encore commencés par un pointage (après le dernier départ) ; on retient le premier qui n'est pas fini.
  const open = ranges.filter((r) => r.end > after && r.start > after - LATE_TOLERANCE_MINUTES);
  const next = open.find((r) => r.end > nowMin);
  if (!next) return last ? "termine" : "absent";
  if (nowMin <= next.start + LATE_TOLERANCE_MINUTES) return "a_venir";
  return "en_retard";
}

/** Heures réelles proposées pour un shift d'après ses périodes pointées (null si rien de pointé ou période en cours). */
export type RealHours = { start: string; end: string; breakMinutes: number; breakClocked: boolean };
export function suggestReal(shift: PlannedShift, sessions: ClockSession[]): RealHours | null {
  if (!sessions.length || sessions.some((s) => !s.end)) return null;
  const sorted = [...sessions].sort((a, b) => a.start.getTime() - b.start.getTime());
  const first = sorted[0]!, last = sorted[sorted.length - 1]!;
  const span = Math.round((last.end!.getTime() - first.start.getTime()) / 60000);
  const worked = sorted.reduce((t, s) => t + (s.workedMinutes ?? 0), 0);
  const clockedBreak = Math.max(0, span - worked);
  // Pause non pointée : on retient la pause prévue (le responsable corrige si elle n'a pas été prise).
  const breakClocked = clockedBreak > 0;
  const breakMinutes = Math.min(240, breakClocked ? clockedBreak : Math.min(shift.breakMinutes, Math.max(0, span - 1)));
  return { start: parisHHMM(first.start), end: parisHHMM(last.end!), breakMinutes, breakClocked };
}

/** Durée travaillée (minutes) d'heures réelles « HH:MM ». */
export function realDuration(start: string, end: string, breakMinutes: number): number {
  const r = shiftRange({ startTime: start, endTime: end });
  return Math.max(0, r.end - r.start - breakMinutes);
}

/** Écart (minutes) d'un pointage par rapport à l'heure prévue : positif = plus tard. */
export function minutesLate(plannedHHMM: string, at: Date): number {
  return instantMinutes(at) - serviceMinutes(plannedHHMM);
}

/** Pointage hors tolérance (arrivée en retard, départ anticipé ou tardif de plus de 5 min). */
export function offPlan(plannedHHMM: string, at: Date): boolean {
  return Math.abs(minutesLate(plannedHHMM, at)) > LATE_TOLERANCE_MINUTES;
}

/** Statut d'une ligne d'émargement côté responsable. */
export type EmargementStatus = "valide" | "absent_valide" | "a_traiter" | "en_cours" | "en_retard" | "a_venir" | "sans_shift";
export const EMARGEMENT_STATUS_LABEL: Record<EmargementStatus, string> = {
  valide: "Validé", absent_valide: "Absence validée", a_traiter: "À traiter", en_cours: "En cours", en_retard: "En retard", a_venir: "À venir", sans_shift: "Sans shift",
};
export function emargementStatus(input: { shift: PlannedShift | null; validated: boolean; noShow: boolean; sessions: ClockSession[]; day: string; today: string; now: Date }): EmargementStatus {
  const { shift, validated, noShow, sessions, day, today, now } = input;
  if (!shift) return "sans_shift";
  if (validated) return noShow ? "absent_valide" : "valide";
  if (sessions.some((s) => !s.end)) return "en_cours";
  if (day > today) return "a_venir";
  if (day === today && !sessions.length && instantMinutes(now) < shiftRange(shift).end) {
    return instantMinutes(now) > shiftRange(shift).start + LATE_TOLERANCE_MINUTES ? "en_retard" : "a_venir";
  }
  return "a_traiter";
}

/** Initiales pour l'avatar (« Léa Martin » → « LM »). */
export function initials(first: string, last: string): string {
  return `${first.trim().charAt(0)}${last.trim().charAt(0)}`.toUpperCase() || "?";
}

/**
 * Rapprochement prévu / réel d'un shift (V2 §5) : retard, départ anticipé, arrivée anticipée, dépassement,
 * durée réelle avant pauses, pauses, durée réelle de travail et écart avec le temps prévu. Minutes entières.
 * Exemple : prévu 11:00-23:00, réel 11:15-23:10 → retard 15, dépassement 10, durée brute 715 (11 h 55).
 */
export type ShiftGap = {
  lateMin: number; earlyArrivalMin: number; earlyLeaveMin: number; overrunMin: number;
  grossMin: number; breakMin: number; netMin: number; plannedNetMin: number; deltaMin: number;
};
export function shiftGap(planned: { start: string; end: string; breakMinutes: number }, real: { start: string; end: string; breakMinutes: number }): ShiftGap {
  const p = shiftRange({ startTime: planned.start, endTime: planned.end });
  const r = shiftRange({ startTime: real.start, endTime: real.end });
  const grossMin = r.end - r.start;
  const netMin = Math.max(0, grossMin - real.breakMinutes);
  const plannedNetMin = Math.max(0, p.end - p.start - planned.breakMinutes);
  return {
    lateMin: Math.max(0, r.start - p.start), earlyArrivalMin: Math.max(0, p.start - r.start),
    earlyLeaveMin: Math.max(0, p.end - r.end), overrunMin: Math.max(0, r.end - p.end),
    grossMin, breakMin: real.breakMinutes, netMin, plannedNetMin, deltaMin: netMin - plannedNetMin,
  };
}

/** « 715 » → « 11 h 55 » ; négatif : « -0 h 20 ». */
export function hoursText(min: number): string {
  const sign = min < 0 ? "-" : "";
  const a = Math.abs(min);
  return `${sign}${Math.floor(a / 60)} h ${String(a % 60).padStart(2, "0")}`;
}

/** Valeur de référence d'un shift avant validation : validation précédente, sinon pointages, sinon planning prévu. */
export type ShiftReference = { source: "valide" | "pointage" | "prevu"; noShow: boolean; start: string | null; end: string | null; breakMinutes: number | null };
export type ShiftAdjustment = { field: "start" | "end" | "break" | "no_show"; oldValue: string | null; newValue: string | null };

/** Champs qui changent entre la référence et les heures validées (aucun = rien à justifier). */
export function adjustmentDiff(ref: ShiftReference, next: { noShow: boolean; start: string | null; end: string | null; breakMinutes: number | null }): ShiftAdjustment[] {
  const out: ShiftAdjustment[] = [];
  if (ref.noShow !== next.noShow) out.push({ field: "no_show", oldValue: ref.noShow ? "absent" : "présent", newValue: next.noShow ? "absent" : "présent" });
  if (next.noShow) return out;
  if (ref.start !== next.start) out.push({ field: "start", oldValue: ref.start, newValue: next.start });
  if (ref.end !== next.end) out.push({ field: "end", oldValue: ref.end, newValue: next.end });
  const rb = ref.breakMinutes === null ? null : String(ref.breakMinutes), nb = next.breakMinutes === null ? null : String(next.breakMinutes);
  if (rb !== nb) out.push({ field: "break", oldValue: rb, newValue: nb });
  return out;
}
export const ADJUSTMENT_FIELD_LABEL: Record<ShiftAdjustment["field"], string> = { start: "Arrivée", end: "Départ", break: "Pause (min)", no_show: "Présence" };
export const REFERENCE_SOURCE_LABEL: Record<ShiftReference["source"], string> = { valide: "validation précédente", pointage: "pointage", prevu: "planning prévu" };
