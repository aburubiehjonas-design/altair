/**
 * Émargement (v0.176) : règles pures de la borne « shifts du jour » et du rapport d'émargement du responsable.
 * Minutes entières, aucune base de données, aucun montant.
 * Une journée de service va de 5 h à 5 h le lendemain : une heure avant 5 h compte après minuit (fermetures tardives).
 */
import {
  LATE_TOLERANCE_MINUTES,
  NIGHT_SERVICE_MAX_MS,
  SERVICE_DAY_CUTOFF_HOUR,
  bestShift,
  farFromPlan,
  instantMinutes,
  morningOf,
  nightMinute,
  parisDate,
  parisHHMM,
  plannedRange,
  serviceDay,
  periodRange,
  type ClockKind,
  type ClockSession,
} from "./clock";
import { workedMinutes } from "./heures-murales";
import { dateFr } from "@/lib/format/premier-du-mois";

/** « HH:MM » → minutes depuis le début de la journée de service (avant 5 h : +24 h). */
export function serviceMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return (h < SERVICE_DAY_CUTOFF_HOUR ? h + 24 : h) * 60 + m;
}

export type PlannedShift = { id: string; startTime: string; endTime: string; breakMinutes: number };

export { instantMinutes, plannedRange as shiftRange };

/**
 * Rattache chaque période pointée (arrivée → départ) au shift prévu qui la recouvre le plus ;
 * sans recouvrement, au shift dont le début est le plus proche. Permet les journées en coupure (deux shifts).
 * Les périodes sans aucun shift ce jour-là restent dans `unassigned`.
 */
export function assignSessions(
  shifts: PlannedShift[],
  sessions: ClockSession[],
  now: Date,
  day?: string,
): { byShift: Map<string, ClockSession[]>; unassigned: ClockSession[] } {
  const byShift = new Map<string, ClockSession[]>(shifts.map((s) => [s.id, []]));
  const unassigned: ClockSession[] = [];
  const nowMin = instantMinutes(now, day);
  const ranges = shifts.map(plannedRange);
  for (const se of sessions) {
    if (!shifts.length) {
      unassigned.push(se);
      continue;
    }
    const best = shifts[bestShift(periodRange(se, sessions, nowMin, day), ranges)]!;
    byShift.get(best.id)!.push(se);
  }
  return { byShift, unassigned };
}

/** Statut d'une carte de la borne. */
export type KioskStatus = "a_venir" | "en_retard" | "en_cours" | "en_pause" | "termine" | "absent" | "sans_shift";
export const KIOSK_STATUS_LABEL: Record<KioskStatus, string> = {
  a_venir: "À venir",
  en_retard: "En retard",
  en_cours: "En cours",
  en_pause: "En pause",
  termine: "Terminé",
  absent: "Pas venu",
  sans_shift: "Sans shift prévu",
};

/**
 * Phrase de la borne quand personne ne manque. Avant le premier service, personne n'est encore attendu : « Tout le monde
 * attendu est arrivé » faisait croire que l'équipe était là (C11-092).
 */
export const kioskNobodyMissing = (statuses: readonly string[]): string =>
  !statuses.length
    ? "Personne n'est prévu aujourd'hui."
    : statuses.every((x) => x === "a_venir")
      ? "Personne n'est attendu pour l'instant."
      : "Tout le monde attendu est arrivé.";

/**
 * Statut d'un salarié sur la borne, d'après ses shifts du jour, son dernier pointage et l'heure.
 * Après un départ, s'il reste un shift plus tard (coupure) encore sans pointage, le statut redevient « à venir » ou « en retard ».
 */
export function kioskStatus(input: {
  shifts: PlannedShift[];
  last: { kind: ClockKind; at: Date } | null;
  now: Date;
  /** Journée de ces shifts (sinon : une heure avant 5 h est la nuit de la veille). */
  day?: string;
}): KioskStatus {
  const { shifts, last, now, day } = input;
  if (last?.kind === "in" || last?.kind === "break_end") return "en_cours";
  if (last?.kind === "break_start") return "en_pause";
  const nowMin = instantMinutes(now, day);
  const ranges = shifts.map(plannedRange).sort((x, y) => x.start - y.start);
  const after = last ? instantMinutes(last.at, day) : -Infinity;
  if (!shifts.length) return last ? "termine" : "sans_shift";
  // Shifts pas encore commencés par un pointage (après le dernier départ) ; on retient le premier qui n'est pas fini.
  const open = ranges.filter((r) => r.end > after && r.start > after - LATE_TOLERANCE_MINUTES);
  const next = open.find((r) => r.end > nowMin);
  if (!next) return last ? "termine" : "absent";
  if (nowMin > next.start + LATE_TOLERANCE_MINUTES) return "en_retard";
  // Audit RH du 18/12 (RHP-03, v0.596) : un shift plus tôt dans la journée, fini et jamais pointé (coupure : service du
  // matin manqué), n'est pas effacé par le shift du soir encore à venir : « Pas venu », comme dans l'Émargement.
  if (open.some((r) => r.end <= nowMin)) return "absent";
  return "a_venir";
}

/**
 * Shift déjà terminé sans aucun pointage ce jour-là (AP-12, audit applis v0.571) : la borne le signale même si un autre
 * shift est encore à venir (avant : « Tout le monde attendu est arrivé » alors que le service du midi était manqué).
 * Renvoie l'heure de début du premier shift manqué, ou null.
 */
export function missedShift(input: {
  shifts: PlannedShift[];
  last: { kind: ClockKind; at: Date } | null;
  now: Date;
  day?: string;
}): string | null {
  if (input.last) return null;
  const nowMin = instantMinutes(input.now, input.day);
  const gone = input.shifts
    .filter((s) => plannedRange(s).end <= nowMin)
    .sort((a, b) => plannedRange(a).start - plannedRange(b).start);
  return gone[0]?.startTime.slice(0, 5) ?? null;
}

/** Au-delà, un simple retard est peu probable : la personne travaille sans doute déjà (appli Planning, tour 133). */
export const FORGOTTEN_IN_MINUTES = 60;
/** Début (« 10:00 ») du service commencé depuis une heure ou plus sans arrivée pointée, sinon null. */
export function forgottenArrival(input: {
  shifts: PlannedShift[];
  last: { kind: ClockKind; at: Date } | null;
  now: Date;
  day?: string;
}): string | null {
  const nowMin = instantMinutes(input.now, input.day);
  // Le plus récent : en coupure, le service du soir compte plus que celui du midi.
  const shift = [...input.shifts]
    .sort((a, b) => plannedRange(b).start - plannedRange(a).start)
    .find((s) => plannedRange(s).start + FORGOTTEN_IN_MINUTES <= nowMin);
  if (!shift) return null;
  const status = kioskStatus({ ...input, shifts: [shift] });
  return status === "en_retard" || status === "absent" ? shift.startTime.slice(0, 5) : null;
}

/** Pause réelle la plus longue : une grande coupure dans un seul shift (14 h 30 à 19 h) dépasse les 4 h d'une pause prévue. */
export const MAX_REAL_BREAK_MINUTES = 600;

/** Heures réelles proposées pour un shift d'après ses périodes pointées (null si rien de pointé ou période en cours). */
export type RealHours = {
  start: string;
  end: string;
  breakMinutes: number;
  breakClocked: boolean;
  breakUnended?: boolean;
  /** Heure pointée à plus de deux heures du service prévu : à vérifier avant de valider (tour 177). */
  farFromPlan?: string;
};
export function suggestReal(shift: PlannedShift, sessions: ClockSession[], day?: string): RealHours | null {
  if (!sessions.length || sessions.some((s) => !s.end)) return null;
  const sorted = [...sessions].sort((a, b) => a.start.getTime() - b.start.getTime());
  const first = sorted[0]!,
    last = sorted[sorted.length - 1]!;
  const span = Math.round((last.end!.getTime() - first.start.getTime()) / 60000);
  const worked = sorted.reduce((t, s) => t + (s.workedMinutes ?? 0), 0);
  const clockedBreak = Math.max(0, span - worked);
  // Pause non pointée : on retient la pause prévue (le responsable corrige si elle n'a pas été prise).
  const breakClocked = clockedBreak > 0;
  // La pause pointée est reprise en entier : ramenée à 4 h, une longue coupure devenait du temps payé (AP-103).
  const breakMinutes = breakClocked ? clockedBreak : Math.min(shift.breakMinutes, Math.max(0, span - 1));
  const far = farFromPlan([shift], sorted, day)[0];
  return {
    start: parisHHMM(first.start),
    end: parisHHMM(last.end!),
    breakMinutes,
    breakClocked,
    ...(sorted.some((s) => s.breakUnended) ? { breakUnended: true } : {}),
    ...(far ? { farFromPlan: far } : {}),
  };
}

/** Durée travaillée (minutes) d'heures réelles « HH:MM ». */
export function realDuration(start: string, end: string, breakMinutes: number, day?: string): number {
  // Nuit du changement d'heure : le temps écoulé, comme la paie (tour 178).
  if (day) return workedMinutes({ date: day, startTime: start, endTime: end, breakMinutes });
  const r = plannedRange({ startTime: start, endTime: end });
  return Math.max(0, r.end - r.start - breakMinutes);
}

/**
 * Services d'une même journée dont les heures réelles se chevauchent pour la même personne (C02-300) : ces heures seraient
 * payées deux fois. Dit à la saisie, sans attendre la fin de mois.
 */
export function overlappingKeys(
  lines: readonly { key: string; employeeId: string; start: string; end: string }[],
): Set<string> {
  const out = new Set<string>();
  const ranges = lines.map((l) => ({ ...l, ...plannedRange({ startTime: l.start, endTime: l.end }) }));
  for (const [i, a] of ranges.entries())
    for (const b of ranges.slice(i + 1))
      if (a.employeeId === b.employeeId && a.start < b.end && b.start < a.end) out.add(a.key).add(b.key);
  return out;
}

/** Au plus 4 h de part et d'autre de 5 h : les deux heures se suivent, elles ne sont pas à un jour d'écart. */
const AROUND_CUTOFF_MINUTES = 24 * 60 - 4 * 60;

/**
 * Écart (minutes) entre deux heures d'un même service : positif = plus tard. La journée de service change à 5 h : sans
 * correction, 4 h 55 pour 5 h 30 donnerait 23 h 25 de retard au lieu de 35 min d'avance (contre-audit 360°, C02-021).
 */
export function minutesApart(plannedHHMM: string, actualHHMM: string): number {
  const gap = serviceMinutes(actualHHMM) - serviceMinutes(plannedHHMM);
  if (gap > AROUND_CUTOFF_MINUTES) return gap - 24 * 60;
  if (gap < -AROUND_CUTOFF_MINUTES) return gap + 24 * 60;
  return gap;
}

/** Écart (minutes) d'un pointage par rapport à l'heure prévue : positif = plus tard. */
export function minutesLate(plannedHHMM: string, at: Date): number {
  return minutesApart(plannedHHMM, parisHHMM(at));
}

/** Pointage hors tolérance (arrivée en retard, départ anticipé ou tardif de plus de 5 min). */
export function offPlan(plannedHHMM: string, at: Date): boolean {
  return Math.abs(minutesLate(plannedHHMM, at)) > LATE_TOLERANCE_MINUTES;
}

/** Statut d'une ligne d'émargement côté responsable. */
export type EmargementStatus =
  | "valide"
  | "absent_valide"
  | "a_traiter"
  | "pointage_a_valider"
  | "en_cours"
  | "en_retard"
  | "a_venir"
  | "sans_shift"
  | "annule";
export const EMARGEMENT_STATUS_LABEL: Record<EmargementStatus, string> = {
  valide: "Validé",
  absent_valide: "Absence validée",
  a_traiter: "À traiter",
  pointage_a_valider: "Pointage à valider",
  en_cours: "En cours",
  en_retard: "En retard",
  a_venir: "À venir",
  sans_shift: "Sans shift",
  annule: "Pointage annulé",
};
export function emargementStatus(input: {
  shift: PlannedShift | null;
  validated: boolean;
  noShow: boolean;
  sessions: ClockSession[];
  /** Pointages faits sans réseau, pas encore acceptés par le responsable. */
  pending?: boolean;
  /** Tous les pointages de la personne sont annulés : sans shift, il ne reste rien à regarder (tour 32). */
  cancelled?: boolean;
  /** Une autre arrivée a suivi sans départ : le service est fini, son départ manque (tour 36). */
  forgotOut?: boolean;
  day: string;
  today: string;
  now: Date;
}): EmargementStatus {
  const { shift, validated, noShow, sessions, pending, day, today, now } = input;
  if (!shift) return input.cancelled ? "annule" : "sans_shift";
  if (validated) return noShow ? "absent_valide" : "valide";
  // Il a pointé sans réseau : ni en retard, ni « pas venu ». Ses pointages s'acceptent d'abord.
  if (pending) return "pointage_a_valider";
  // Journée passée restée sans départ : un oubli à traiter, pas un service « en cours » (hors service de nuit d'hier).
  const openFrom = sessions.filter((s) => !s.end).map((s) => s.start.getTime());
  if (
    openFrom.length &&
    !input.forgotOut &&
    (day >= today || now.getTime() - Math.min(...openFrom) < NIGHT_SERVICE_MAX_MS)
  )
    return "en_cours";
  const morning = morningOf(now, day);
  if (day > today && !morning) return "a_venir";
  if ((day === today || morning) && !sessions.length && instantMinutes(now, day) < plannedRange(shift).end) {
    return instantMinutes(now, day) > plannedRange(shift).start + LATE_TOLERANCE_MINUTES ? "en_retard" : "a_venir";
  }
  // Service de nuit qui finit après 5 h : attendu jusqu'à la fin prévue, comme dans la Pointeuse.
  const night = sessions.length ? null : nightMinute([shift], day, now);
  return night !== null && night < plannedRange(shift).end ? "en_retard" : "a_traiter";
}

/** Initiales pour l'avatar (« Léa Martin » → « LM »). */
export function initials(first: string, last: string): string {
  return `${first.trim().charAt(0)}${last.trim().charAt(0)}`.toUpperCase() || "?";
}

/** Tolérance pour « le pointage colle au planning » (audit RH R-17) : un quart d'heure à l'arrivée et au départ. */
export const MATCH_TOLERANCE_MINUTES = 15;
const hm = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
/** Écart en minutes entre deux heures « HH:MM », en tenant compte du passage de minuit (23:55 / 00:05 = 10 min). */
export function clockGap(a: string, b: string): number {
  const d = Math.abs(hm(a) - hm(b)) % 1440;
  return Math.min(d, 1440 - d);
}
/**
 * Vrai si les heures réelles proposées par le pointage collent au shift prévu (arrivée et départ à un quart d'heure près).
 * Une journée sans pointage ne colle jamais : elle reste à confirmer par le responsable.
 */
export function matchesPlan(
  planned: { start: string; end: string },
  real: { start: string; end: string } | null,
  tolerance = MATCH_TOLERANCE_MINUTES,
): boolean {
  if (!real) return false;
  return clockGap(planned.start, real.start) <= tolerance && clockGap(planned.end, real.end) <= tolerance;
}

/** Oubli de pointage (audit RH R-18) : rappel un quart d'heure après le début prévu, et plus du tout passé 2 heures. */
export const MISSED_CLOCK_AFTER_MINUTES = 15;
export const MISSED_CLOCK_WINDOW_MINUTES = 120;
/**
 * Vrai si un shift commencé à `start` (HH:MM) mérite un rappel à `nowHHMM` (journée de service : après minuit = +24 h).
 * `morning` : 4 h 50 est le matin même du shift (ouverture à 4 h 30), pas la nuit d'après.
 */
export function missedClockDue(
  start: string,
  nowHHMM: string,
  morning = false,
  window = MISSED_CLOCK_WINDOW_MINUTES,
): boolean {
  const late =
    serviceMinutes(nowHHMM) - (morning ? 1440 : 0) - plannedRange({ startTime: start, endTime: start }).start;
  return late >= MISSED_CLOCK_AFTER_MINUTES && late <= window;
}

/**
 * Audit applis 23/12 (v0.839) : entre minuit et 5 h, la borne montre encore les shifts de la veille (journée de
 * service). Sans le dire, « Alex n'a pas pointé pour le service de 11 h 00 » à 1 h 30 se lisait comme une absence du
 * jour. Renvoie « mardi 22 décembre » dans ce cas, sinon null.
 */
export function kioskEveLabel(now: Date): string | null {
  const day = serviceDay(now);
  if (day === parisDate(now)) return null;
  return dateFr({ timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(
    new Date(`${day}T12:00:00Z`),
  );
}
