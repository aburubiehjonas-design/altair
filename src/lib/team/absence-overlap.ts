import { aLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { addDays, overlapsPart } from "@/lib/team/planning";

type Part = string;
/** Un jour déjà posé au planning (`from` = `to`) ou une demande encore en attente. */
export type AwaySpan = { employeeId: string; name: string; from: string; to: string; part: Part; waiting: boolean };
export type AwayColleague = { name: string; from: string; to: string; waiting: boolean };

/**
 * Collègues de la même équipe absents pendant une demande, jours qui se suivent regroupés et limités aux dates demandées.
 * Jamais le motif : seules les dates servent à décider (C02-169).
 */
export function awayDuring(
  request: { employeeId: string; startDate: string; endDate: string; part: Part },
  spans: readonly AwaySpan[],
): AwayColleague[] {
  const out: (AwayColleague & { employeeId: string })[] = [];
  const hits = spans
    .filter(
      (s) =>
        s.employeeId !== request.employeeId &&
        s.from <= request.endDate &&
        s.to >= request.startDate &&
        overlapsPart(s.part, request.part),
    )
    .map((s) => ({
      ...s,
      from: s.from < request.startDate ? request.startDate : s.from,
      to: s.to > request.endDate ? request.endDate : s.to,
    }))
    .sort(
      (a, b) =>
        Number(a.waiting) - Number(b.waiting) ||
        a.employeeId.localeCompare(b.employeeId) ||
        a.from.localeCompare(b.from),
    );
  for (const { employeeId, name, from, to, waiting } of hits) {
    const last = out.at(-1);
    if (last && last.employeeId === employeeId && last.waiting === waiting && from <= addDays(last.to, 1)) {
      if (to > last.to) last.to = to;
    } else out.push({ employeeId, name, from, to, waiting });
  }
  return out.map(({ name, from, to, waiting }) => ({ name, from, to, waiting }));
}

const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const AWAY_SHOWN = 6;
/** Six absences écrites, les autres comptées : dans une grande équipe, chaque demande citait tout le monde (C02-316). */
export const awayText = (rows: readonly AwayColleague[]): string => {
  const rest = rows.length - AWAY_SHOWN;
  const shown = rows
    .slice(0, AWAY_SHOWN)
    .map((r) => `${r.name} ${r.from === r.to ? `le ${d(r.from)}` : `du ${d(r.from)} au ${d(r.to)}`}`)
    .join(", ");
  return rest > 0 ? `${shown} et ${pluriel(rest, "autre absence")}` : shown;
};

/** Service déjà prévu pendant une demande d'absence ; `place` : l'autre restaurant, s'il est en prêt. */
export type PlannedShift = { date: string; startTime: string; endTime: string; place?: string | null };

/** Services que la demande ferait sauter. Même coupure à 14 h que le planning ; un service de nuit est « après-midi ». */
export function shiftsDuring<S extends PlannedShift>(
  request: { startDate: string; endDate: string; part: Part },
  shifts: readonly S[],
): S[] {
  return shifts.filter((s) => {
    if (s.date < request.startDate || s.date > request.endDate) return false;
    if (request.part === "matin") return s.startTime < "14:00";
    if (request.part === "apres_midi") return s.startTime >= "14:00" || s.endTime > "14:00" || s.endTime <= s.startTime;
    return true;
  });
}

const PLANNED_SHOWN = 4;
/** « 12/01 (18:00 – 23:00), 13/01 (10:00 – 15:00) et 2 autres » */
export function plannedText(rows: readonly PlannedShift[]): string {
  const shown = rows
    .slice(0, PLANNED_SHOWN)
    .map(
      (s) =>
        `${d(s.date)} (${s.startTime.slice(0, 5)} – ${s.endTime.slice(0, 5)}${s.place ? ` ${aLieu(s.place)}` : ""})`,
    );
  const rest = rows.length - shown.length;
  return `${shown.join(", ")}${rest ? ` et ${pluriel(rest, "autre")}` : ""}`;
}
