/**
 * Vue Mois du planning (audit 360°, C02-002). Les heures viennent de `monthPlanningData`, comme l'export du mois : validées,
 * sinon pointées, sinon prévues. L'écran et le tableau envoyé à la comptable donnent donc toujours les mêmes chiffres.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays, fmtHours, mondayOf } from "@/lib/team/planning";
import type { MonthGridCell } from "@/lib/team/planning-month-grille";
import { monthPlanningData } from "./planning-export-mois";

export interface MonthViewCell extends MonthGridCell {
  date: string;
  /** Horaires du jour (« 10:00-14:30 »), dans l'ordre ; vide sans shift. */
  times: string[];
  /** Premier shift du jour : ouvert d'un appui. */
  shiftId: string | null;
}
export interface MonthViewRow {
  id: string;
  name: string;
  contract: string;
  position: string;
  hours: string;
  workedDays: number;
  cells: MonthViewCell[];
}
export interface MonthViewDay {
  date: string;
  day: number;
  weekday: string;
  weekend: boolean;
  holiday: string | null;
  monday: string;
  /** Salariés qui travaillent ce jour-là, services à pourvoir. */
  people: number;
  open: number;
}

export async function planningMonthView(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  opts: { team?: string | null; now?: Date } = {},
  dbx: DB = defaultDb,
) {
  // Droits, mois et établissement contrôlés ici, avant toute autre lecture.
  const data = await monthPlanningData(ctx, establishmentId, month, { now: opts.now, screen: true }, dbx);
  const first = `${month}-01`,
    last = addDays(first, data.days.length - 1);
  const shifts = await dbx
    .select({
      id: schema.shifts.id,
      employeeId: schema.shifts.employeeId,
      team: schema.shifts.team,
      date: schema.shifts.date,
      startTime: schema.shifts.startTime,
      endTime: schema.shifts.endTime,
    })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        gte(schema.shifts.date, first),
        lte(schema.shifts.date, last),
      ),
    )
    .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime));
  const all = data.groups.flatMap((g) => g.rows.map((r) => ({ position: g.name, r })));
  const ids = all.map((x) => x.r.id!);
  // Un jour vide n'est un repos que s'il a été posé : sinon la case reste vide, prête à planifier.
  const rests = ids.length
    ? await dbx
        .select({ employeeId: schema.planningAbsences.employeeId, date: schema.planningAbsences.date })
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, ids),
            eq(schema.planningAbsences.kind, "repos_hebdo"),
            gte(schema.planningAbsences.date, first),
            lte(schema.planningAbsences.date, last),
          ),
        )
    : [];
  const restKeys = new Set(rests.map((r) => `${r.employeeId}|${r.date}`));
  const byCell = new Map<string, typeof shifts>();
  for (const x of shifts) {
    if (!x.employeeId) continue;
    const k = `${x.employeeId}|${x.date}`;
    byCell.set(k, [...(byCell.get(k) ?? []), x]);
  }
  const teams = [...new Set([...all.map((x) => x.r.team!), ...shifts.map((x) => x.team)])].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const team = opts.team && teams.includes(opts.team) ? opts.team : null;
  const shown = team ? all.filter((x) => x.r.team === team) : all;
  const sections = teams
    .map((name) => ({
      name,
      rows: shown
        .filter((x) => x.r.team === name)
        .map(({ position, r }): MonthViewRow => ({
          id: r.id!,
          name: r.name,
          contract: r.contract,
          position,
          hours: r.hours,
          workedDays: r.workedDays,
          cells: r.cells.map((c, i) => {
            const date = addDays(first, i),
              own = byCell.get(`${r.id}|${date}`) ?? [];
            return {
              ...c,
              ...(c.style === "rest" && !restKeys.has(`${r.id}|${date}`) ? { text: "" } : {}),
              date,
              times: own.map((x) => `${x.startTime.slice(0, 5)}-${x.endTime.slice(0, 5)}`),
              shiftId: own[0]?.id ?? null,
            };
          }),
        })),
    }))
    .filter((s) => s.rows.length);
  const days: MonthViewDay[] = data.days.map((d, i) => {
    const date = addDays(first, i);
    return {
      ...d,
      date,
      monday: mondayOf(date),
      people: shown.filter((x) => x.r.cells[i]!.style === "work").length,
      open: shifts.filter((x) => x.date === date && !x.employeeId && (!team || x.team === team)).length,
    };
  });
  return {
    month,
    monthLabel: data.monthLabel,
    status: data.status,
    teams,
    team,
    days,
    sections,
    totalHours: fmtHours(shown.reduce((n, x) => n + x.r.minutes!, 0)),
    open: days.reduce((n, d) => n + d.open, 0),
  };
}
export type PlanningMonthView = Awaited<ReturnType<typeof planningMonthView>>;
