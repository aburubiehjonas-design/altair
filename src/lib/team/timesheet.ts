/**
 * Relevé d'heures mensuel d'un salarié (v0.101) : pour chaque jour du mois, heures planifiées, pointages et heures retenues
 * (même règle que la préparation de paie : shift validé, sinon pointage, sinon planning, signalé). Fonctions pures, testées.
 * Document de suivi signé par les deux parties, pas un bulletin de paie : aucun montant.
 */
import { deNom } from "@/lib/format/lieu";
import { accord, pluriel } from "@/lib/format/pluriel";
import type { Block } from "@/lib/documents/pdf";
import { ABSENCE_KINDS, addDays } from "./planning";
import { buildSessions, parisHHMM, type ClockKind } from "./clock";
import { chooseDayMinutes, type DayClockEvent, type DayShift, type HoursMethod } from "./day-hours";

/** « HEURES DU MOIS D'AOÛT 2026 ». */
export const timesheetTitle = (month: string) => `Heures du mois ${deNom(monthLabel(month))}`.toUpperCase();

export interface TimesheetShift extends DayShift {
  date: string;
  establishmentId: string;
}
export interface TimesheetEvent extends DayClockEvent {
  day: string;
  establishmentId: string;
}
export interface TimesheetAbsence {
  date: string;
  kind: string;
  part: string;
}
export interface TimesheetDay {
  date: string;
  planned: string;
  clocked: string;
  absence: string;
  plannedMin: number;
  minutes: number;
  method: HoursMethod | null;
  pendingClock: number;
  /** Journée en partie validée (PEO-10). */
  partial: boolean;
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const WEEKDAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
/** « 7 h 30 » (minutes entières, sans flottant). */
export const hm = (min: number) =>
  `${min < 0 ? "-" : ""}${Math.floor(Math.abs(min) / 60)} h ${String(Math.abs(min) % 60).padStart(2, "0")}`;
export const METHOD_LABEL: Record<HoursMethod, string> = {
  validated: "Validé",
  clock: "Pointage",
  planning: "Planning",
};

export function monthDays(month: string): string[] {
  const out: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
}
const isoWeekday = (iso: string) => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7;

/**
 * Heures d'une journée : chaque restaurant avec sa propre règle, puis la somme, comme à la paie (C02-291). Midi validé ici et
 * soir pointé ailleurs : le relevé signé ne gardait que le pointage. La méthode affichée est la moins sûre des deux.
 */
function hoursOfDay(shifts: readonly TimesheetShift[], events: readonly TimesheetEvent[]) {
  const sites = [...new Set([...shifts, ...events].map((x) => x.establishmentId))];
  const parts = sites.map((site) => {
    const ev = events.filter((e) => e.establishmentId === site);
    const ok = ev.filter((e) => e.status === "ok").map((e) => ({ kind: e.kind as ClockKind, at: e.at }));
    return {
      h: chooseDayMinutes(
        shifts.filter((s) => s.establishmentId === site),
        ev,
        { plannedFallback: "any" },
      ),
      sessions: ok.length ? buildSessions(ok).sessions : [],
    };
  });
  const sum = (f: (h: (typeof parts)[number]["h"]) => number) => parts.reduce((n, x) => n + f(x.h), 0);
  const methods = new Set(parts.flatMap((x) => (x.h.method ? [x.h.method] : [])));
  return {
    plannedMin: sum((h) => h.plannedMin),
    minutes: sum((h) => h.minutes),
    pendingClock: sum((h) => h.pendingClock),
    method: (["planning", "clock", "validated"] as const).find((m) => methods.has(m)) ?? null,
    partial: parts.some((x) => x.h.partial) || (methods.has("validated") && methods.size > 1),
    sessions: parts.flatMap((x) => x.sessions).sort((a, b) => a.start.getTime() - b.start.getTime()),
  };
}

export function timesheetDays(
  month: string,
  shifts: readonly TimesheetShift[],
  events: readonly TimesheetEvent[],
  absences: readonly TimesheetAbsence[],
): TimesheetDay[] {
  return monthDays(month).map((date) => {
    const mine = shifts.filter((s) => s.date === date).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const { sessions, ...h } = hoursOfDay(
      mine,
      events.filter((e) => e.day === date),
    );
    const abs = absences
      .filter((a) => a.date === date)
      .map(
        (a) => `${ABSENCE_KINDS.find((k) => k.code === a.kind)?.short ?? a.kind}${a.part === "journee" ? "" : " (½)"}`,
      );
    return {
      date,
      planned: mine
        .filter((s) => !s.noShow || s.validatedAt)
        .map((s) => `${s.startTime}-${s.endTime}${s.breakMinutes ? ` (pause ${s.breakMinutes} min)` : ""}`)
        .join(", "),
      clocked: sessions.map((s) => `${parisHHMM(s.start)}-${s.end ? parisHHMM(s.end) : "?"}`).join(", "),
      absence: abs.join(", "),
      ...h,
    };
  });
}

export function timesheetTotals(days: readonly TimesheetDay[]) {
  const sum = (f: (d: TimesheetDay) => number) => days.reduce((t, d) => t + f(d), 0);
  // Semaines civiles (lundi → dimanche) recoupant le mois : seuls les jours du mois sont comptés.
  const weeks: { from: string; to: string; minutes: number; plannedMin: number }[] = [];
  for (const d of days) {
    const w = weeks.at(-1);
    if (!w || isoWeekday(d.date) === 0)
      weeks.push({ from: d.date, to: d.date, minutes: d.minutes, plannedMin: d.plannedMin });
    else {
      w.to = d.date;
      w.minutes += d.minutes;
      w.plannedMin += d.plannedMin;
    }
  }
  return {
    plannedMin: sum((d) => d.plannedMin),
    minutes: sum((d) => d.minutes),
    pendingClock: sum((d) => d.pendingClock),
    byMethod: {
      validated: sum((d) => (d.method === "validated" ? 1 : 0)),
      clock: sum((d) => (d.method === "clock" && d.minutes ? 1 : 0)),
      planning: sum((d) => (d.method === "planning" ? 1 : 0)),
    },
    weeks,
  };
}

const short = (iso: string) => `${WEEKDAYS[isoWeekday(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Blocs du relevé ; l'en-tête (employeur, salarié) et les signatures sont fournis par l'appelant. */
export function timesheetBlocks(
  month: string,
  days: readonly TimesheetDay[],
  info: { contractLabel: string | null; /** Mois en cours : dernier jour repris. */ until?: string | null },
): Block[] {
  const t = timesheetTotals(days);
  const rows = days
    .filter((d) => d.plannedMin || d.minutes || d.absence || d.clocked || d.pendingClock)
    .map((d) => [
      short(d.date),
      d.planned || "-",
      d.clocked || (d.pendingClock ? "à valider" : "-"),
      d.absence || "",
      d.minutes || d.method === "validated" ? hm(d.minutes) : "-",
      d.method ? `${METHOD_LABEL[d.method]}${d.partial ? " (en partie validé)" : ""}` : "",
    ]);
  return [
    { kind: "heading", text: timesheetTitle(month) },
    ...(info.contractLabel ? [{ kind: "para" as const, text: `Contrat : ${info.contractLabel}` }] : []),
    ...(info.until
      ? [
          {
            kind: "para" as const,
            text: `Mois en cours : relevé arrêté au ${info.until.split("-").reverse().join("/")}. Les jours suivants n'y figurent pas.`,
          },
        ]
      : []),
    rows.length
      ? {
          kind: "table",
          columns: [
            { label: "Jour", width: 1.1 },
            { label: "Planifié", width: 2.2 },
            { label: "Pointé", width: 1.8 },
            { label: "Absence", width: 1 },
            { label: "Retenu", width: 0.9, align: "right" },
            { label: "Source", width: 0.9 },
          ],
          rows,
          size: 7.5,
        }
      : { kind: "para", text: "Aucune heure planifiée, pointée ni absence sur ce mois." },
    { kind: "heading", text: "TOTAUX" },
    {
      kind: "table",
      columns: [
        { label: "Semaine", width: 2 },
        { label: "Planifié", width: 1, align: "right" },
        { label: "Retenu", width: 1, align: "right" },
      ],
      rows: [
        ...t.weeks.map((w) => [`du ${short(w.from)} au ${short(w.to)}`, hm(w.plannedMin), hm(w.minutes)]),
        ["Total du mois", hm(t.plannedMin), hm(t.minutes)],
      ],
      size: 8.5,
    },
    {
      kind: "para",
      text: `Écart retenu - planifié : ${hm(t.minutes - t.plannedMin)}.${t.byMethod.planning ? ` ${pluriel(t.byMethod.planning, "jour retenu")} sur le planning faute de pointage ou de validation.` : ""}${t.pendingClock ? ` ${pluriel(t.pendingClock, "pointage")} à valider, non ${accord(t.pendingClock, "compté")}.` : ""}`,
      size: 9,
    },
    {
      kind: "para",
      text: "Heures retenues : shift validé par le responsable, sinon pointage, sinon planning. Les semaines à cheval sur deux mois ne comptent ici que les jours du mois ; les heures complémentaires et supplémentaires sont détaillées dans la préparation de paie. Ce relevé n'est pas un bulletin de paie.",
      size: 8,
    },
  ];
}
