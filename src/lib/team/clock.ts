/**
 * Pointeuse (phase 4, module « Pointeuse ») : règles pures, sans base de données.
 * Les durées sont des minutes entières (aucun montant ici).
 * Journée de service : un pointage entre minuit et 5 h compte pour la veille (fermetures tardives).
 */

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
  hors_ligne: "Borne hors ligne",
  qr: "QR code (téléphone)",
  telephone: "Téléphone",
};

/** Heure (Paris) avant laquelle un pointage compte pour la journée de la veille. */
export const SERVICE_DAY_CUTOFF_HOUR = 5;
/** Tolérance avant de signaler un retard ou un départ anticipé. */
export const LATE_TOLERANCE_MINUTES = 5;
/** Un pointage hors ligne de plus de 24 h n'est plus accepté. */
export const OFFLINE_MAX_AGE_HOURS = 24;

// Créé une seule fois : un Intl.DateTimeFormat coûte cher à construire et la page Planning l'appelait des centaines de fois.
const PARIS_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const parts = (d: Date) => {
  const p = PARIS_PARTS.formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { y: g("year"), m: g("month"), d: g("day"), h: Number(g("hour")), min: Number(g("minute")) };
};

/** Heure de Paris « HH:MM ». */
export function parisHHMM(d: Date): string {
  const p = parts(d);
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

/** Date de Paris « AAAA-MM-JJ ». */
export function parisDate(d: Date): string {
  const p = parts(d);
  return `${p.y}-${p.m}-${p.d}`;
}

/** Journée de service d'un pointage (avant 5 h : la veille). */
export function serviceDay(at: Date): string {
  const p = parts(at);
  if (p.h >= SERVICE_DAY_CUTOFF_HOUR) return `${p.y}-${p.m}-${p.d}`;
  const prev = new Date(Date.UTC(Number(p.y), Number(p.m) - 1, Number(p.d) - 1));
  return prev.toISOString().slice(0, 10);
}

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

export type ClockEventLite = { kind: ClockKind; at: Date };
export type ClockSession = {
  start: Date;
  end: Date | null;
  breakMinutes: number;
  workedMinutes: number | null;
  openBreak: boolean;
};

const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));

/**
 * Regroupe les pointages d'une journée en périodes de travail (arrivée → départ), pauses déduites.
 * Les pointages incohérents (départ sans arrivée, double arrivée) sont signalés, jamais inventés.
 */
export function buildSessions(events: ClockEventLite[]): { sessions: ClockSession[]; issues: string[] } {
  const ev = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  const sessions: ClockSession[] = [];
  const issues: string[] = [];
  let cur: { start: Date; breakMinutes: number; breakStart: Date | null } | null = null;
  const close = (end: Date | null) => {
    if (!cur) return;
    let breakMinutes = cur.breakMinutes,
      openBreak = false;
    if (cur.breakStart) {
      if (end) breakMinutes += minutesBetween(cur.breakStart, end);
      else openBreak = true;
    }
    const worked = end ? Math.max(0, minutesBetween(cur.start, end) - breakMinutes) : null;
    sessions.push({ start: cur.start, end, breakMinutes, workedMinutes: worked, openBreak });
    cur = null;
  };
  for (const e of ev) {
    if (e.kind === "in") {
      if (cur) {
        issues.push(`Arrivée à ${parisHHMM(e.at)} sans départ avant`);
        close(null);
      }
      cur = { start: e.at, breakMinutes: 0, breakStart: null };
    } else if (!cur) {
      issues.push(`${CLOCK_KIND_LABEL[e.kind]} à ${parisHHMM(e.at)} sans arrivée`);
    } else if (e.kind === "break_start") {
      if (cur.breakStart) issues.push(`Deux débuts de pause (${parisHHMM(e.at)})`);
      else cur.breakStart = e.at;
    } else if (e.kind === "break_end") {
      if (!cur.breakStart) issues.push(`Fin de pause à ${parisHHMM(e.at)} sans début`);
      else {
        cur.breakMinutes += minutesBetween(cur.breakStart, e.at);
        cur.breakStart = null;
      }
    } else {
      close(e.at);
    }
  }
  if (cur) close(null);
  if (sessions.some((s) => s.end === null)) issues.push("Départ non pointé");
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

export type PlannedShift = { startTime: string; endTime: string; breakMinutes: number };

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
  /** Arrivée − début prévu (peut être négatif) ; null sans shift ou sans pointage. */
  lateMinutes: number | null;
  /** Fin prévue − départ de la dernière période terminée ; null sinon. */
  earlyMinutes: number | null;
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

export function planGaps(shifts: PlannedShift[], sessions: ClockSession[], now: Date, day: string): PlanGaps {
  const nowMinutes =
    serviceDay(now) === day ? serviceMinutes(parisHHMM(now)) : day < serviceDay(now) ? Infinity : -Infinity;
  const worked = workedMinutes(sessions);
  const openSession = sessions.some((x) => x.end === null);
  if (!shifts.length) {
    return {
      noShift: true,
      noClock: false,
      firstStart: null,
      plannedEndMinutes: null,
      lateMinutes: null,
      earlyMinutes: null,
      openSession,
      workedMinutes: worked,
      plannedMinutes: 0,
      overtimeMinutes: null,
      nowMinutes,
    };
  }
  const first = [...shifts].sort((a, b) => serviceMinutes(a.startTime) - serviceMinutes(b.startTime))[0]!;
  const lastEnd = Math.max(
    ...shifts.map((x) => {
      const st = serviceMinutes(x.startTime);
      let en = serviceMinutes(x.endTime);
      if (en <= st) en += 1440;
      return en;
    }),
  );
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
      noClock: nowMinutes > serviceMinutes(first.startTime) + LATE_TOLERANCE_MINUTES,
      lateMinutes: null,
      earlyMinutes: null,
      overtimeMinutes: null,
    };
  }
  const arrive = serviceMinutes(parisHHMM(sessions[0]!.start));
  const lastSession = sessions[sessions.length - 1]!;
  const earlyMinutes = lastSession.end ? lastEnd - serviceMinutes(parisHHMM(lastSession.end)) : null;
  return {
    ...base,
    noClock: false,
    lateMinutes: arrive - serviceMinutes(first.startTime),
    earlyMinutes,
    overtimeMinutes: worked === null ? null : worked - planned,
  };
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
  if (g.lateMinutes !== null && g.lateMinutes > LATE_TOLERANCE_MINUTES) out.push(`Retard de ${g.lateMinutes} min`);
  if (g.earlyMinutes !== null && g.earlyMinutes > LATE_TOLERANCE_MINUTES)
    out.push(`Départ ${g.earlyMinutes} min avant la fin prévue`);
  return out;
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
  const st = serviceMinutes(s.startTime);
  let en = serviceMinutes(s.endTime);
  if (en <= st) en += 1440;
  return Math.max(0, en - st - s.breakMinutes);
}

const OPEN_KINDS: readonly ClockKind[] = ["in", "break_start", "break_end"];
/** Au-delà, une période restée ouverte la veille est un oubli de départ, pas un service de nuit en cours. */
const NIGHT_SERVICE_MAX_MS = 16 * 3600_000;
const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/**
 * Journée de service d'un pointage (RH-05, v0.542). La coupure de 5 h ne suffit pas aux services de nuit :
 * - une période ouverte la veille (arrivée sans départ depuis moins de 16 h) reçoit la pause ou le départ, quelle que soit
 *   l'heure (bar qui ferme à 6 h) ; c'est aussi l'état que la borne affiche ;
 * - une arrivée avant 5 h après une journée déjà terminée ouvre la journée du calendrier (ouverture à 4 h 30).
 * `lastOf(jour)` : dernier pointage valable de ce salarié ce jour-là. `kind` null : jour de l'état affiché.
 */
export function resolvePunchDay(
  at: Date,
  kind: ClockKind | null,
  lastOf: (day: string) => ClockEventLite | null,
): string {
  const base = serviceDay(at);
  const cal = parisDate(at);
  const open = (d: string) => {
    const l = lastOf(d);
    return Boolean(l && OPEN_KINDS.includes(l.kind) && at.getTime() - l.at.getTime() < NIGHT_SERVICE_MAX_MS);
  };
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

/** La journée de service contient-elle le passage à l'heure d'hiver (heure de 2 h vécue deux fois) ? */
export const hasRepeatedHour = (day: string) =>
  ["02:00", "02:30", "02:59"].some((t) => parisCandidates(day, t).length === 2);
