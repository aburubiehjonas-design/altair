import { SERVICE_DAY_CUTOFF_HOUR, parisDate, parisHHMM, serviceDay } from "./heure-paris";
import { workedMinutes as shiftMinutes } from "./heures-murales";

/**
 * Pointeuse (phase 4, module « Pointeuse ») : règles pures, sans base de données.
 * Les durées sont des minutes entières (aucun montant ici).
 * Journée de service : un pointage entre minuit et 5 h compte pour la veille (fermetures tardives).
 */

export { SERVICE_DAY_CUTOFF_HOUR, parisDate, parisHHMM, serviceDay };

export const CLOCK_KINDS = ["in", "break_start", "break_end", "out"] as const;
export type ClockKind = (typeof CLOCK_KINDS)[number];

export const CLOCK_KIND_LABEL: Record<ClockKind, string> = {
  in: "Arrivée",
  break_start: "Début de pause",
  break_end: "Fin de pause",
  out: "Départ",
};

export const CLOCK_SOURCE_LABEL: Record<string, string> = {
  borne: "Borne",
  manuel: "Saisie du responsable",
  hors_ligne: "Hors ligne",
  qr: "QR code (téléphone)",
  telephone: "Téléphone",
};

/** Tolérance avant de signaler un retard ou un départ anticipé. */
export const LATE_TOLERANCE_MINUTES = 5;
/** Un pointage gardé sur un téléphone n'est plus accepté après 24 h. */
export const OFFLINE_MAX_AGE_HOURS = 24;
/** Sur la borne, 7 jours (tour 25) : une coupure de deux jours faisait refuser toute la première journée, avec ses signatures. */
export const KIOSK_OFFLINE_MAX_AGE_DAYS = 7;
const DAY = 86_400_000;

/** État d'un salarié d'après son dernier pointage valable. */
export type ClockState = "absent" | "present" | "pause" | "parti";
export function stateAfter(last: ClockKind | null): ClockState {
  if (last === "in" || last === "break_end") return "present";
  if (last === "break_start") return "pause";
  if (last === "out") return "parti";
  return "absent";
}
export const CLOCK_STATE_LABEL: Record<ClockState, string> = {
  absent: "Pas encore arrivé",
  present: "Présent",
  pause: "En pause",
  parti: "Parti",
};

/** Pointages possibles après le dernier : on peut revenir après un départ (service en coupure). */
export function allowedNext(last: ClockKind | null): ClockKind[] {
  switch (last) {
    case "in":
    case "break_end":
      return ["break_start", "out"];
    case "break_start":
      return ["break_end", "out"];
    default:
      return ["in"];
  }
}

/**
 * Ce que proposent le téléphone et la borne, et si la période encore ouverte date de la veille (tour 100). Passé 5 h, un départ oublié la
 * veille laissait seulement « Départ » : le salarié qui reprend à 10 h ne pouvait pas pointer son arrivée. Elle est
 * proposée en plus, car un service de nuit peut aussi être encore en cours. `opener` : même chose avant 5 h pour qui ouvre ce matin.
 */
export function phoneNext(
  last: ClockKind | null,
  day: string,
  now: Date,
  opener = false,
): { next: ClockKind[]; eve: boolean } {
  const next = allowedNext(last);
  const eve = last !== null && last !== "out" && day < (opener ? parisDate(now) : serviceDay(now));
  return { next: eve ? [...next, "in"] : next, eve };
}

/**
 * Suite proposée après un pointage encore gardé sur le téléphone. Gardé la veille et resté ouvert (coupure jusqu'au lendemain,
 * départ oublié) : l'arrivée du matin est proposée en plus (tour 24). `today` : journée de service en cours.
 */
export function nextAfterKept(kept: { kind: ClockKind; at: string }, today: string): ClockKind[] {
  const next = allowedNext(kept.kind);
  return kept.kind !== "out" && serviceDay(new Date(kept.at)) < today ? [...next, "in"] : next;
}

/**
 * Pointages faits sans réseau qui répètent ce qui est déjà pointé (tour 155) : une arrivée gardée sur le téléphone alors que la
 * borne avait la sienne. Acceptés avec les autres, ils ouvraient une période sans fin et la journée perdait ses heures.
 * `events` : la journée d'un salarié dans un restaurant, sans les pointages annulés. Rien n'est annulé d'office : le
 * responsable sait si c'est un double ou un départ oublié.
 */
export function repeatedPending(
  events: readonly { id: string; kind: string; at: Date; status: string }[],
): Set<string> {
  const ev = events.filter((e) => e.status !== "annule").sort((a, b) => a.at.getTime() - b.at.getTime());
  const follows = (last: string | null, kind: string) =>
    allowedNext(last as ClockKind | null).includes(kind as ClockKind);
  const out = new Set<string>();
  let last: string | null = null;
  ev.forEach((e, i) => {
    if (e.status === "a_valider") {
      const after = ev[i + 1];
      const repeatsBefore = last !== null && !follows(last, e.kind);
      const repeatsAfter =
        after?.status === "ok" && after.kind === e.kind && follows(last, after.kind) && !follows(e.kind, after.kind);
      if (repeatsBefore || repeatsAfter) return void out.add(e.id);
    }
    last = e.kind;
  });
  return out;
}

export type ClockEventLite = { kind: ClockKind; at: Date };
export type ClockSession = {
  start: Date;
  end: Date | null;
  breakMinutes: number;
  workedMinutes: number | null;
  openBreak: boolean;
  /** Longue pause close par le départ, ou juste avant : sans doute une fin de pause oubliée, tout le reste est décompté. */
  breakUnended?: boolean;
  /** Pauses pointées : leur heure est connue, une pause prise la nuit n'est pas une heure de nuit (C02-205). */
  breaks: { start: Date; end: Date }[];
};

const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));

export const MISSING_OUT = "Départ non pointé";
/**
 * Fin de pause oubliée (appli Planning, tour 130) : jusqu'au départ, tout passait en pause, et la journée était reportée sans un
 * mot avec quelques heures de moins. En dessous d'une heure, la personne est simplement partie pendant sa pause.
 */
export const UNENDED_BREAK_MINUTES = 60;
/** « Reprendre » touché juste avant de partir : la fin de pause a été pointée après coup, le résultat est le même. */
const LATE_BREAK_END_MINUTES = 5;

/** Heure du début (« 14:00 ») d'une pause qui dure, sinon null : on le dit au salarié avant qu'il touche « Départ » (tour 131). */
export function longBreakSince(last: ClockEventLite | null, now: Date): string | null {
  return last?.kind === "break_start" && minutesBetween(last.at, now) >= UNENDED_BREAK_MINUTES
    ? parisHHMM(last.at)
    : null;
}

/** Période dont la fin de pause n'a jamais été pointée : le salarié peut dire quand il a repris (tour 135). */
export const missesBreakEnd = (s: ClockSession) =>
  !!s.breakUnended && !!s.end && s.breaks.at(-1)?.end.getTime() === s.end.getTime();

/** Fin du message d'un départ ou d'une pause sans arrivée avant : ces heures ne sont dans aucune période. */
export const NO_ARRIVAL = " sans arrivée";

/**
 * Regroupe les pointages d'une journée en périodes de travail (arrivée → départ), pauses déduites.
 * Les pointages incohérents (départ sans arrivée, double arrivée) sont signalés, jamais inventés.
 */
export function buildSessions(events: ClockEventLite[]): { sessions: ClockSession[]; issues: string[] } {
  const ev = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const sessions: ClockSession[] = [];
  const issues: string[] = [];
  let cur: { start: Date; breakMinutes: number; breakStart: Date | null; breaks: ClockSession["breaks"] } | null = null;
  const close = (end: Date | null) => {
    if (!cur) return;
    let breakMinutes = cur.breakMinutes,
      openBreak = false,
      breakUnended = false;
    if (cur.breakStart) {
      if (end) {
        const rest = minutesBetween(cur.breakStart, end);
        breakUnended = rest >= UNENDED_BREAK_MINUTES;
        if (breakUnended) issues.push(`Fin de pause non pointée (pause commencée à ${parisHHMM(cur.breakStart)})`);
        breakMinutes += rest;
        cur.breaks.push({ start: cur.breakStart, end });
      } else openBreak = true;
    } else if (end) {
      const rest = cur.breaks.at(-1);
      if (
        rest &&
        minutesBetween(rest.start, rest.end) >= UNENDED_BREAK_MINUTES &&
        minutesBetween(rest.end, end) <= LATE_BREAK_END_MINUTES
      ) {
        breakUnended = true;
        issues.push(`Fin de pause pointée juste avant le départ (pause commencée à ${parisHHMM(rest.start)})`);
      }
    }
    const worked = end ? Math.max(0, minutesBetween(cur.start, end) - breakMinutes) : null;
    sessions.push({
      start: cur.start,
      end,
      breakMinutes,
      workedMinutes: worked,
      openBreak,
      ...(breakUnended ? { breakUnended } : {}),
      breaks: cur.breaks,
    });
    cur = null;
  };
  for (const e of ev) {
    if (e.kind === "in") {
      if (cur) {
        issues.push(`Arrivée à ${parisHHMM(e.at)} sans départ avant`);
        close(null);
      }
      cur = { start: e.at, breakMinutes: 0, breakStart: null, breaks: [] };
    } else if (!cur) {
      issues.push(`${CLOCK_KIND_LABEL[e.kind]} à ${parisHHMM(e.at)}${NO_ARRIVAL}`);
    } else if (e.kind === "break_start") {
      if (cur.breakStart) issues.push(`Deux débuts de pause (${parisHHMM(e.at)})`);
      else cur.breakStart = e.at;
    } else if (e.kind === "break_end") {
      if (!cur.breakStart) issues.push(`Fin de pause à ${parisHHMM(e.at)} sans début`);
      else {
        cur.breakMinutes += minutesBetween(cur.breakStart, e.at);
        cur.breaks.push({ start: cur.breakStart, end: e.at });
        cur.breakStart = null;
      }
    } else {
      close(e.at);
    }
  }
  if (cur) close(null);
  if (sessions.some((s) => s.end === null)) issues.push(MISSING_OUT);
  return { sessions, issues };
}

/** Minutes travaillées, ou null si une période n'est pas terminée. */
export function workedMinutes(sessions: ClockSession[]): number | null {
  if (!sessions.length) return 0;
  if (sessions.some((s) => s.workedMinutes === null)) return null;
  return sessions.reduce((t, s) => t + (s.workedMinutes ?? 0), 0);
}

/** Minutes depuis le début de la journée de service (après minuit : +24 h). */
export function serviceMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const v = h * 60 + m;
  return h < SERVICE_DAY_CUTOFF_HOUR ? v + 1440 : v;
}

/** `date` connue : la nuit du changement d'heure compte le temps réellement écoulé, comme au planning (tour 151). */
export type PlannedShift = { startTime: string; endTime: string; breakMinutes: number; date?: string };

/** Une ouverture très matinale commence à 3 h au plus tôt ; avant, c'est encore la nuit de la veille. */
export const opensEarly = (hhmm: string) => hhmm >= "03:00" && hhmm < "05:00";
const clockMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Avant 5 h, le matin même du jour `day` : quelqu'un qui ouvre, et non la nuit qui suit ce jour. */
export const morningOf = (at: Date, day: string): boolean =>
  parisDate(at) === day && parisHHMM(at) < `0${SERVICE_DAY_CUTOFF_HOUR}:00`;

/**
 * Minutes d'un instant dans la journée `day`. Avant 5 h le matin même du jour, c'est le début de la journée (ouverture à
 * 4 h 30), pas la nuit d'après : comptée à +24 h, une arrivée de 4 h 55 pour 5 h donnait 1 435 min de retard (tour 18).
 */
export function instantMinutes(at: Date, day?: string): number {
  const h = parisHHMM(at);
  return day && morningOf(at, day) ? clockMinutes(h) : serviceMinutes(h);
}

/**
 * Début et fin d'un shift en minutes de journée de service (fin après minuit : au-delà de 24 h). Un service qui commence
 * entre 3 h et 5 h ouvre sa journée : avant, il n'était jamais « En retard » ni « Pas pointé » (tour 18).
 */
export const plannedRange = (s: Pick<PlannedShift, "startTime" | "endTime">): { start: number; end: number } => {
  const early = opensEarly(s.startTime);
  const start = early ? clockMinutes(s.startTime) : serviceMinutes(s.startTime);
  let end = early ? clockMinutes(s.endTime) : serviceMinutes(s.endTime);
  if (end <= start) end += 1440;
  return { start, end };
};

/**
 * Période pointée en minutes de journée de service. Une fin plus petite que le début est le lendemain matin (service de
 * nuit fini à 6 h) : sans cela, un départ à l'heure passait pour un départ avec 24 h d'avance.
 * Période en cours : jusqu'à `openEnd` (maintenant).
 */
export function sessionRange(
  s: Pick<ClockSession, "start" | "end">,
  openEnd: number,
  day?: string,
): { start: number; end: number } {
  const start = instantMinutes(s.start, day);
  if (!s.end) return { start, end: Math.max(start, openEnd) };
  let end = instantMinutes(s.end, day);
  // Période de moins de 2 h : heure vécue deux fois (passage à l'heure d'hiver), pas un lendemain.
  if (end < start && s.end.getTime() - s.start.getTime() > 2 * 3600_000) end += 1440;
  return { start, end: Math.max(start, end) };
}

/** Départ oublié, puis une autre arrivée : heure de cette arrivée ; null si la période a son départ, ou si rien ne la suit. */
export const nextArrival = (x: ClockSession, sessions: readonly ClockSession[]): Date | null =>
  x.end ? null : (sessions.find((y) => y.start > x.start)?.start ?? null);

/**
 * Comme `sessionRange`, parmi les périodes de la journée : une période sans départ s'arrête à l'arrivée suivante (tour 36).
 * Étirée jusqu'à maintenant, celle du midi recouvrait le soir et changeait de service.
 */
export const periodRange = (x: ClockSession, sessions: readonly ClockSession[], openEnd: number, day?: string) =>
  sessionRange({ start: x.start, end: x.end ?? nextArrival(x, sessions) }, openEnd, day);

/** Rang de la période → rang du shift qu'elle recouvre le plus ; sans recouvrement, celui dont le début est le plus proche. */
export function bestShift(range: { start: number; end: number }, shifts: { start: number; end: number }[]): number {
  let best = 0,
    bestOverlap = -1,
    bestGap = Infinity;
  shifts.forEach((r, i) => {
    const overlap = Math.max(0, Math.min(range.end, r.end) - Math.max(range.start, r.start));
    const gap = Math.abs(range.start - r.start);
    if (overlap > bestOverlap || (overlap === bestOverlap && gap < bestGap)) {
      best = i;
      bestOverlap = overlap;
      bestGap = gap;
    }
  });
  return best;
}

/** Écarts d'un service de la journée (une coupure en compte deux). */
export interface ServiceGap {
  startTime: string;
  lateMinutes: number | null;
  earlyMinutes: number | null;
  /** Aucune période pointée ne touche ce service. */
  unclocked: boolean;
}

/** Écarts structurés entre le prévu et le pointé d'une journée de service (minutes entières, jamais de montant). */
export interface PlanGaps {
  /** Aucun shift prévu ce jour. */
  noShift: boolean;
  /** Shift prévu, aucun pointage, et l'heure de début (+ tolérance) est passée. */
  noClock: boolean;
  /** Heure de début du premier shift (« HH:MM »), null sans shift. */
  firstStart: string | null;
  /** Fin du dernier shift en minutes de journée de service (après minuit : +24 h), null sans shift. */
  plannedEndMinutes: number | null;
  /** Arrivée − début prévu (peut être négatif) ; null sans shift ou sans pointage. En coupure : le plus grand retard. */
  lateMinutes: number | null;
  /** Début du service auquel se rapporte `lateMinutes` (« HH:MM ») ; null si `lateMinutes` l'est. */
  lateStart: string | null;
  /** Fin prévue − départ de la dernière période terminée ; null sinon. En coupure : la plus grande avance. */
  earlyMinutes: number | null;
  /** Détail service par service, dans l'ordre de la journée. */
  services: ServiceGap[];
  /** Une période de travail n'a pas de départ pointé. */
  openSession: boolean;
  /** Minutes travaillées, null si une période n'est pas terminée. */
  workedMinutes: number | null;
  /** Somme des shifts prévus (pauses déduites). */
  plannedMinutes: number;
  /** workedMinutes − plannedMinutes, null sans shift ou si une période n'est pas terminée. */
  overtimeMinutes: number | null;
  /** Minute « maintenant » de la journée `day` (Infinity si la journée est passée, -Infinity si elle est à venir). */
  nowMinutes: number;
}

/**
 * Service de nuit prévu au-delà de 5 h (21 h à 7 h) : au matin, minute de ce service en cours, comptée depuis la veille.
 * La journée tourne à 5 h : dès 5 h 01, la personne attendue passait « Pas pointé » avec deux heures encore à faire (tour 21).
 * null : `day` n'est pas la veille, ou aucun service de ce jour ne dépasse 5 h.
 */
export function nightMinute(shifts: PlannedShift[], day: string, now: Date): number | null {
  const cal = parisDate(now);
  // Exactement un jour d'écart entre les deux dates.
  if (Date.parse(cal) - Date.parse(day) !== 86_400_000) return null;
  const last = Math.max(...shifts.map((x) => plannedRange(x).end));
  return last > (24 + SERVICE_DAY_CUTOFF_HOUR) * 60 ? clockMinutes(parisHHMM(now)) + 1440 : null;
}

export function planGaps(shifts: PlannedShift[], sessions: ClockSession[], now: Date, day: string): PlanGaps {
  // Avant 5 h, la journée du matin même a déjà commencé pour qui ouvre à 4 h 30.
  const started = serviceDay(now) === day || morningOf(now, day);
  const nowMinutes = started
    ? instantMinutes(now, day)
    : (nightMinute(shifts, day, now) ?? (day < serviceDay(now) ? Infinity : -Infinity));
  const worked = workedMinutes(sessions);
  const openSession = sessions.some((x) => x.end === null);
  if (!shifts.length) {
    return {
      noShift: true,
      noClock: false,
      firstStart: null,
      plannedEndMinutes: null,
      lateMinutes: null,
      lateStart: null,
      earlyMinutes: null,
      services: [],
      openSession,
      workedMinutes: worked,
      plannedMinutes: 0,
      overtimeMinutes: null,
      nowMinutes,
    };
  }
  const ordered = shifts
    .map((x) => ({ startTime: x.startTime, ...plannedRange(x) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const first = ordered[0]!;
  const lastEnd = Math.max(...ordered.map((x) => x.end));
  const planned = shifts.reduce((t, x) => t + plannedMinutes(x), 0);
  const base = {
    noShift: false,
    firstStart: first.startTime,
    plannedEndMinutes: lastEnd,
    openSession,
    workedMinutes: worked,
    plannedMinutes: planned,
    nowMinutes,
  };
  if (!sessions.length) {
    return {
      ...base,
      noClock: nowMinutes > first.start + LATE_TOLERANCE_MINUTES,
      lateMinutes: null,
      lateStart: null,
      earlyMinutes: null,
      services: ordered.map((x) => ({
        startTime: x.startTime,
        lateMinutes: null,
        earlyMinutes: null,
        unclocked: true,
      })),
      overtimeMinutes: null,
    };
  }
  // Coupure (deux services) : chaque période est comparée au service qu'elle recouvre, jamais à la fin du dernier shift.
  // Avant, un départ normal à 15 h après le midi s'affichait « Départ 480 min avant la fin prévue ».
  const worn = sessions
    .map((x) => {
      const r = periodRange(x, sessions, nowMinutes, day);
      return { ...r, open: !x.end, cut: !!nextArrival(x, sessions), best: bestShift(r, ordered) };
    })
    .sort((a, b) => a.start - b.start);
  const services = ordered.map((x, i): ServiceGap => {
    const mine = worn.filter((w) => w.best === i || (!w.cut && w.start < x.end && w.end > x.start));
    if (!mine.length) return { startTime: x.startTime, lateMinutes: null, earlyMinutes: null, unclocked: true };
    return {
      startTime: x.startTime,
      lateMinutes: mine[0]!.start - x.start,
      earlyMinutes: mine.some((w) => w.open) ? null : x.end - Math.max(...mine.map((w) => w.end)),
      unclocked: false,
    };
  });
  const worst = services
    .filter((x) => x.lateMinutes !== null)
    .reduce<ServiceGap | null>((m, x) => (!m || x.lateMinutes! > m.lateMinutes! ? x : m), null);
  const early = services.flatMap((x) => (x.earlyMinutes === null ? [] : [x.earlyMinutes]));
  return {
    ...base,
    noClock: false,
    lateMinutes: worst?.lateMinutes ?? null,
    lateStart: worst?.startTime ?? null,
    earlyMinutes: early.length ? Math.max(...early) : null,
    services,
    overtimeMinutes: worked === null ? null : worked - planned,
  };
}

/**
 * Quelqu'un d'attendu aujourd'hui sans aucun pointage : « En retard » pendant son service, comme sur l'émargement, puis
 * « Pas pointé » une fois le dernier service fini (C02-172). null : son heure n'est pas encore passée, ou il a pointé.
 */
export const lateLabel = (g: Pick<PlanGaps, "noClock" | "nowMinutes" | "plannedEndMinutes">) =>
  !g.noClock ? null : g.plannedEndMinutes !== null && g.nowMinutes >= g.plannedEndMinutes ? "Pas pointé" : "En retard";

/** Au-delà de deux heures hors du service prévu, une heure pointée est plus souvent un oubli qu'un service prolongé (tour 177). */
export const FAR_FROM_PLAN_MINUTES = 120;
/**
 * Arrivée bien avant le début prévu ou départ bien après la fin : « Départ » touché le lendemain, ou en revenant le soir,
 * ajoutait des heures jamais faites, reportées sans un mot. Une période qui couvre deux services est déjà mise de côté.
 */
export function farFromPlan(shifts: PlannedShift[], sessions: ClockSession[], day?: string): string[] {
  const ranges = shifts.map(plannedRange);
  if (!ranges.length) return [];
  return sessions.flatMap((s) => {
    const r = sessionRange(s, 0, day);
    if (ranges.filter((g) => r.start < g.end && r.end > g.start).length > 1) return [];
    const i = bestShift(r, ranges);
    const early = ranges[i]!.start - r.start,
      late = s.end ? r.end - ranges[i]!.end : 0;
    const of = shifts.length > 1 ? ` (service de ${shifts[i]!.startTime.slice(0, 5)})` : "";
    return [
      ...(early > FAR_FROM_PLAN_MINUTES
        ? [`Arrivée à ${parisHHMM(s.start)}, ${fmtMinutes(early)} avant le début prévu${of}`]
        : []),
      ...(late > FAR_FROM_PLAN_MINUTES
        ? [`Départ à ${parisHHMM(s.end!)}, ${fmtMinutes(late)} après la fin prévue${of}`]
        : []),
    ];
  });
}

/** Écarts entre le prévu et le pointé (retard, départ anticipé, absence, présence hors planning). */
export function compareWithPlan(shifts: PlannedShift[], sessions: ClockSession[], now: Date, day: string): string[] {
  const g = planGaps(shifts, sessions, now, day);
  const out: string[] = [];
  if (g.noShift) {
    if (sessions.length) out.push("Pointé sans shift prévu");
    return out;
  }
  if (!sessions.length) {
    if (g.noClock) out.push(`Pas de pointage (prévu à ${g.firstStart})`);
    return out;
  }
  const several = g.services.length > 1;
  for (const x of g.services) {
    const of = several ? ` (service de ${x.startTime})` : "";
    if (x.unclocked) {
      if (g.nowMinutes > plannedRange({ startTime: x.startTime, endTime: "00:00" }).start + LATE_TOLERANCE_MINUTES)
        out.push(`Service de ${x.startTime} sans pointage`);
      continue;
    }
    if (x.lateMinutes !== null && x.lateMinutes > LATE_TOLERANCE_MINUTES)
      out.push(`Retard de ${x.lateMinutes} min${of}`);
    if (x.earlyMinutes !== null && x.earlyMinutes > LATE_TOLERANCE_MINUTES)
      out.push(`Départ ${x.earlyMinutes} min avant la fin prévue${of}`);
  }
  return [...out, ...farFromPlan(shifts, sessions, day)];
}

/** Durée lisible : 7 h 05. */
export function fmtMinutes(m: number | null | undefined): string {
  if (m === null || m === undefined) return "Donnée manquante";
  const sign = m < 0 ? "−" : "";
  const a = Math.abs(m);
  return `${sign}${Math.floor(a / 60)} h ${String(a % 60).padStart(2, "0")}`;
}

/** Durée prévue d'un shift (pause déduite), fin après minuit gérée. */
export function plannedMinutes(s: PlannedShift): number {
  return shiftMinutes(s);
}

/**
 * Minutes prévues des shifts déjà commencés à cet instant. Entre midi et soir, le service du soir n'est pas encore dû :
 * comparé à la journée entière, l'écart annonçait « −4 h » à toute l'équipe de coupure (C11-093).
 */
export function dueMinutes(shifts: readonly PlannedShift[], day: string, now: Date): number {
  const daysLater = Math.round((Date.parse(serviceDay(now)) - Date.parse(day)) / 86_400_000);
  const at = serviceMinutes(parisHHMM(now)) + daysLater * 1440;
  return shifts.reduce((t, s) => (plannedRange(s).start <= at ? t + plannedMinutes(s) : t), 0);
}

const OPEN_KINDS: readonly ClockKind[] = ["in", "break_start", "break_end"];
/** Au-delà, une période restée ouverte la veille est un oubli de départ, pas un service de nuit en cours. */
export const NIGHT_SERVICE_MAX_MS = 16 * 3600_000;
const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Au-delà de la fin prévue, un départ toujours pas pointé est signalé (avant, le salarié finit simplement son service). */
export const STILL_WORKING_MINUTES = 30;
/**
 * Le salarié est-il en train de travailler ? Dernière période ouverte depuis moins de 16 h, et fin prévue pas dépassée de
 * plus d'une demi-heure (sans shift ce jour-là : tant qu'elle est ouverte). Son départ n'est alors pas un oubli.
 */
export function stillWorking(sessions: ClockSession[], shifts: PlannedShift[], day: string, now: Date): boolean {
  const last = sessions.at(-1);
  if (!last || last.end || now.getTime() - last.start.getTime() >= NIGHT_SERVICE_MAX_MS) return false;
  // Un autre départ manque plus tôt dans la journée : celui-là est bien un oubli.
  if (sessions.slice(0, -1).some((x) => !x.end)) return false;
  if (!shifts.length) return true;
  const from = instantMinutes(last.start, day);
  const mine = shifts.map(plannedRange).reduce((a, b) => (Math.abs(b.start - from) < Math.abs(a.start - from) ? b : a));
  const daysLater = Math.round((Date.parse(serviceDay(now)) - Date.parse(day)) / 86_400_000);
  return serviceMinutes(parisHHMM(now)) + daysLater * 1440 <= mine.end + STILL_WORKING_MINUTES;
}

/**
 * Départ oublié sur une journée passée (tour 28) : le dernier pointage est une arrivée ou une pause, et plus personne n'est au travail.
 * Ces salariés restaient « Présent » sur la feuille des jours suivants. `events` : pointages valables, ceux à accepter compris.
 */
export function forgotOut(events: ClockEventLite[], shifts: PlannedShift[], day: string, now: Date): boolean {
  const state = stateAfter(events.at(-1)?.kind ?? null);
  return (
    (state === "present" || state === "pause") &&
    day < serviceDay(now) &&
    !stillWorking(buildSessions(events).sessions, shifts, day, now)
  );
}

/**
 * Journée de service d'un pointage (RH-05, v0.542). La coupure de 5 h ne suffit pas aux services de nuit :
 * - une période ouverte la veille (arrivée sans départ depuis moins de 16 h) reçoit la pause ou le départ, quelle que soit
 *   l'heure (bar qui ferme à 6 h) ; c'est aussi l'état que la borne affiche ;
 * - une arrivée avant 5 h après une journée déjà terminée ouvre la journée du calendrier (ouverture à 4 h 30).
 * `lastOf(jour)` : dernier pointage valable de ce salarié ce jour-là. `kind` null : jour de l'état affiché.
 * `opener` : service prévu tôt ce matin (`startsSoon`).
 */
export function resolvePunchDay(
  at: Date,
  kind: ClockKind | null,
  lastOf: (day: string) => ClockEventLite | null,
  opener = false,
): string {
  const base = serviceDay(at);
  const cal = parisDate(at);
  const open = (d: string) => {
    const l = lastOf(d);
    return Boolean(l && OPEN_KINDS.includes(l.kind) && at.getTime() - l.at.getTime() < NIGHT_SERVICE_MAX_MS);
  };
  // Ouverture prévue ce matin (tours 17 et 18) : sa journée est celle du calendrier, sauf service d'hier encore ouvert.
  if (opener && base !== cal && (kind === "in" || (kind === null && !open(base)))) return cal;
  if (kind !== "in") {
    // Avant 5 h, une journée ouverte le jour même (arrivée à 4 h 30) garde ses pointages.
    if (base !== cal && open(cal)) return cal;
    const prev = base === cal ? dayBefore(cal) : null;
    if (prev && !lastOf(base) && open(prev)) return prev;
    return base;
  }
  if (base !== cal && lastOf(base)?.kind === "out") return cal;
  return base;
}

/**
 * Service prévu tôt ce matin, à l'heure `hhmm` d'avant 5 h : dans les deux heures (4 h 55 pour un service de 5 h), ou entre 3 h
 * et 5 h. Avant 3 h, dans l'heure seulement (2 h 50 pour 3 h) : plus tôt, c'est encore la nuit de la veille (tour 20).
 */
export const startsSoon = (startTime: string, hhmm: string): boolean => {
  if (startTime < "03:00" || hhmm >= "05:00") return false;
  const wait = clockMinutes(startTime) - clockMinutes(hhmm);
  return hhmm < "03:00" ? wait <= 60 : wait <= 120 || opensEarly(startTime.slice(0, 5));
};

/** Jours à lire pour `resolvePunchDay` : la veille du calendrier et le jour du calendrier. */
export const punchDayCandidates = (at: Date): string[] => {
  const cal = parisDate(at);
  return [dayBefore(cal), cal];
};

/**
 * Instants possibles d'une heure de Paris saisie pour une journée de service (avant 5 h : le lendemain calendaire).
 * La nuit du passage à l'heure d'hiver, 02:00 à 02:59 existe deux fois (été puis hiver) ; la nuit du passage à l'heure
 * d'été, 02:00 à 02:59 n'existe pas (aucun instant). Audit RH RHP-23 (v0.598).
 */
export function parisCandidates(day: string, hhmm: string): Date[] {
  const [h] = hhmm.split(":").map(Number) as [number];
  const base = new Date(`${day}T12:00:00Z`);
  if (h < SERVICE_DAY_CUTOFF_HOUR) base.setUTCDate(base.getUTCDate() + 1);
  const date = base.toISOString().slice(0, 10);
  return ["+02:00", "+01:00"].map((off) => new Date(`${date}T${hhmm}:00${off}`)).filter((d) => parisHHMM(d) === hhmm);
}

const shiftDate = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** Un départ dit plus de 13 h après l'arrivée du soir est celui d'un autre service, oublié plus tôt dans la journée. */
const NIGHT_OUT_MAX_MS = 13 * 3600_000;

/**
 * Jour à donner à `parisCandidates` pour une heure dite après coup (Pointeuse, tour 17). La limite de 5 h ne suffit pas :
 * - départ ou pause entre 5 h et midi alors que le dernier service a commencé la veille au soir : c'est le lendemain matin.
 *   Avant, le départ de 6 h d'un bar était rangé avant l'arrivée, et la nuit entière restait sans heures ;
 * - arrivée entre 3 h et 5 h d'une personne prévue si tôt, ou dont le premier pointage du jour suit sans arrivée : c'est
 *   l'ouverture du jour même, pas la nuit d'après.
 * `events` : pointages valables de cette journée. `now` : un lendemain matin pas encore arrivé est écarté.
 */
export function forgottenDate(
  day: string,
  hhmm: string,
  kind: ClockKind,
  events: readonly ClockEventLite[],
  { opener = false, now }: { opener?: boolean; now?: Date } = {},
): string {
  const ev = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = ev[0];
  if (kind === "in") {
    if (!opener && !opensEarly(hhmm)) return day;
    if (!first) return opener ? shiftDate(day, -1) : day;
    const early = parisCandidates(shiftDate(day, -1), hhmm)[0];
    const orphan = first.kind !== "in" && !!early && first.at.getTime() - early.getTime() < NIGHT_SERVICE_MAX_MS;
    return orphan && first.at > early ? shiftDate(day, -1) : day;
  }
  const [h] = hhmm.split(":").map(Number) as [number];
  const same = parisCandidates(day, hhmm)[0];
  if (h < SERVICE_DAY_CUTOFF_HOUR || h >= 12 || !first || !same || first.at <= same) return day;
  const next = parisCandidates(shiftDate(day, 1), hhmm)[0]!;
  if (now && next > now) return day;
  const before = ev.filter((e) => e.at < next);
  const came = before.findLast((e) => e.kind === "in");
  const open = allowedNext(before.at(-1)!.kind).includes(kind);
  return came && open && next.getTime() - came.at.getTime() <= NIGHT_OUT_MAX_MS ? shiftDate(day, 1) : day;
}

/** La journée de service contient-elle le passage à l'heure d'hiver (heure de 2 h vécue deux fois) ? */
export const hasRepeatedHour = (day: string) =>
  ["02:00", "02:30", "02:59"].some((t) => parisCandidates(day, t).length === 2);

/** Une journée de la semaine pointée (page « Semaine »). */
export type WeekCell = { day: string; worked: number | null; due: number; running: boolean; pending: number };

/** Total pointé : le service en cours et les pointages à valider n'y sont pas encore ; un vrai départ oublié le laisse inconnu. */
export const weekWorked = (cells: readonly WeekCell[]): number | null =>
  cells.some((c) => c.worked === null && !c.running && !c.pending)
    ? null
    : cells.reduce((t, c) => t + (c.worked ?? 0), 0);

/**
 * Écart à ce jour : journées passées, et celle du jour pour ses services déjà commencés. Une journée qui attend l'accord
 * du responsable n'entre ni d'un côté ni de l'autre : huit heures à valider ne sont pas huit heures perdues (tour 31).
 */
export function weekGap(cells: readonly WeekCell[], today: string): number | null {
  if (weekWorked(cells) === null) return null;
  const known = cells.filter((c) => !c.pending && !c.running && (c.day < today || (c.day === today && !!c.worked)));
  const worked = known.reduce((t, c) => t + (c.worked ?? 0), 0);
  const due = known.reduce((t, c) => t + c.due, 0);
  return worked || due ? worked - due : null;
}
