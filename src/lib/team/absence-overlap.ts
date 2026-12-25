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
export const awayText = (rows: readonly AwayColleague[]): string =>
  rows.map((r) => `${r.name} ${r.from === r.to ? `le ${d(r.from)}` : `du ${d(r.from)} au ${d(r.to)}`}`).join(", ");
