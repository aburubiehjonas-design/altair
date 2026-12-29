/**
 * Contrôle des durées maximales et des repos sur les heures faites, pour la préparation de paie (C02-210, C02-216 à C02-219).
 * Lit ce que le mois ne contient pas : la veille du premier lundi, et les 11 semaines d'avant de chaque salarié en heures. Une
 * semaine courte peut suffire à dépasser la moyenne quand une semaine de congé sort du calcul (CA02-93). L'appelant a vérifié les droits et choisi les restaurants.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { LectureParPortee } from "@/lib/cache/empreinte";
import { allFor } from "@/lib/db/concurrency";
import { schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { chooseDayMinutes, dayNightMinutes, type DayClockEvent, type DayShift } from "@/lib/team/day-hours";
import {
  averageOvers,
  doneRanges,
  doubledMinutes,
  PART_TIME_WINDOW_WEEKS,
  legalOvers,
  mergeBounds,
  hasHourLimits,
  partTimeHabit,
  workRegime,
  type DoneDay,
  type LegalOver,
} from "@/lib/team/heures-legales";
import { isActiveOn } from "@/lib/team/hr";
import { addDays, mondayOf } from "@/lib/team/planning";
import { rangerLong, souffleur } from "@/lib/web/souffleur";

type SiteDay = { shifts: DayShift[]; events: DayClockEvent[] };
type PastDay = Pick<DoneDay, "date" | "minutes" | "regime">;
type Contract = {
  kind: string;
  timeMeasure?: string | null;
  weeklyHours: string | null;
  startDate: string;
  endDate: string | null;
};

const regimeOn = (date: string, contracts: readonly Contract[]) =>
  workRegime(contracts.filter((x) => isActiveOn(x, date)).at(-1));

/** Durée et régime d'une journée faite, comme `doneDay` sans la nuit ni les horaires (vitesse, C10-141). */
export function doneMinutes(date: string, contracts: readonly Contract[], sites: readonly SiteDay[]): PastDay | null {
  let minutes = 0;
  for (const x of sites) {
    const h = chooseDayMinutes(x.shifts, x.events, { plannedFallback: "any" });
    if (h.minutes > 0 && (h.method === "validated" || h.method === "clock")) minutes += h.minutes;
  }
  return minutes > 0 ? { date, minutes, regime: regimeOn(date, contracts) } : null;
}

/** Journée faite dans un ou plusieurs restaurants : heures validées ou pointées seulement. */
export function doneDay(date: string, contracts: readonly Contract[], sites: readonly SiteDay[]): DoneDay | null {
  const parts = sites.flatMap((x) => {
    const h = chooseDayMinutes(x.shifts, x.events, { plannedFallback: "any" });
    return h.minutes > 0 && (h.method === "validated" || h.method === "clock")
      ? [
          {
            minutes: h.minutes,
            night: dayNightMinutes(x.shifts, x.events, h),
            ranges: doneRanges(date, x.shifts, x.events, h.method),
          },
        ]
      : [];
  });
  const ranges = parts.flatMap((x) => x.ranges);
  const doubled = doubledMinutes(ranges);
  return parts.length
    ? {
        date,
        minutes: parts.reduce((t, x) => t + x.minutes, 0),
        nightMin: parts.reduce((t, x) => t + x.night, 0),
        bounds: parts.every((x) => x.ranges.length) ? mergeBounds(ranges) : null,
        ...(doubled > 0 && { doubled }),
        regime: regimeOn(date, contracts),
      }
    : null;
}

export interface LegalPerson {
  id: string;
  team: string;
  birthDate: string | null;
  contracts: readonly Contract[];
  done: DoneDay[];
  /** Durée du contrat (minutes) des semaines à temps partiel, par lundi. */
  partTime: ReadonlyMap<string, number>;
}

/** Journées faites avant le mois : `[from, to]`, pour ces personnes, dans ces restaurants ; `lire` : ce qu'on en retient. */
async function doneBefore<T>(
  organizationId: string,
  sites: string[],
  people: readonly LegalPerson[],
  from: string,
  to: string,
  lire: (date: string, contracts: readonly Contract[], sites: readonly SiteDay[]) => T | null,
  dbx: DB,
): Promise<Map<string, T[]>> {
  const S = schema.shifts,
    C = schema.clockEvents;
  const ids = people.map((p) => p.id);
  if (!ids.length) return new Map();
  const [shifts, events] = await allFor(dbx, [
    () =>
      dbx
        .select({
          employeeId: S.employeeId,
          establishmentId: S.establishmentId,
          date: S.date,
          startTime: S.startTime,
          endTime: S.endTime,
          breakMinutes: S.breakMinutes,
          actualStart: S.actualStart,
          actualEnd: S.actualEnd,
          actualBreakMinutes: S.actualBreakMinutes,
          noShow: S.noShow,
          validatedAt: S.validatedAt,
        })
        .from(S)
        .where(
          and(
            eq(S.organizationId, organizationId),
            inArray(S.establishmentId, sites),
            inArray(S.employeeId, ids),
            expectedShift(),
            gte(S.date, from),
            lte(S.date, to),
          ),
        ),
    () =>
      dbx
        .select({
          employeeId: C.employeeId,
          establishmentId: C.establishmentId,
          day: C.day,
          kind: C.kind,
          at: C.at,
          status: C.status,
        })
        .from(C)
        .where(
          and(
            eq(C.organizationId, organizationId),
            inArray(C.establishmentId, sites),
            inArray(C.employeeId, ids),
            gte(C.day, from),
            lte(C.day, to),
          ),
        )
        .orderBy(asc(C.at)),
  ] as const);
  const cell = (employee: string | null, day: string, site: string) => `${employee}|${day}|${site}`;
  // 14 semaines pour une grande équipe : les autres pages passent pendant le calcul (C10-175).
  const shiftsBy = await rangerLong(shifts, (s) => cell(s.employeeId, s.date, s.establishmentId)),
    eventsBy = await rangerLong(events, (e) => cell(e.employeeId, e.day, e.establishmentId));
  const days = [...new Set([...shifts.map((s) => s.date), ...events.map((e) => e.day)])].sort();
  const souffler = souffleur(),
    out = new Map<string, T[]>();
  for (const p of people) {
    await souffler();
    out.set(
      p.id,
      days.flatMap((day) => {
        const d = lire(
          day,
          p.contracts,
          sites.map((x) => ({
            shifts: shiftsBy.get(cell(p.id, day, x)) ?? [],
            events: eventsBy.get(cell(p.id, day, x)) ?? [],
          })),
        );
        return d ? [d] : [];
      }),
    );
  }
  return out;
}

/**
 * Journées faites avant le mois, gardées par salarié : onze à quatorze semaines relues à chaque ouverture, pour un passé qui
 * ne change presque plus (C10-167). Un service, un pointage, une absence, la fiche ou un contrat modifié fait relire la personne.
 */
const PAST_DAYS = new LectureParPortee<readonly PastDay[]>(["shifts", "clock_events", "planning_absences"], 3000, true);

/** Limites dépassées de chaque salarié ; `from` : premier lundi du mois de paie. */
export async function payrollLegalOvers(
  organizationId: string,
  sites: string[],
  from: string,
  people: readonly LegalPerson[],
  dbx: DB,
): Promise<Map<string, LegalOver[]>> {
  const working = people.filter((p) => p.done.length);
  const eve = addDays(from, -1);
  const eves = await doneBefore(organizationId, sites, working, eve, eve, doneDay, dbx);
  const long = working.filter((p) => p.done.some((d) => hasHourLimits(d.regime)));
  // 11 semaines d'avant pour la moyenne ; 14 pour l'habitude d'un temps partiel, lues seulement s'il y en a un.
  const back = long.some((p) => p.partTime.size) ? PART_TIME_WINDOW_WEEKS - 1 : 11;
  const since = addDays(from, -7 * back);
  const past = await PAST_DAYS.lire(
    dbx,
    organizationId,
    `${since}|${eve}|${[...sites].sort().join()}`,
    long.map((p) => p.id),
    (some) => {
      const stale = new Set(some);
      const who = long.filter((p) => stale.has(p.id));
      return doneBefore(organizationId, sites, who, since, eve, doneMinutes, dbx);
    },
  );
  return new Map(
    working.map((p) => {
      const overs = legalOvers(p.team, p.birthDate, p.done, eves.get(p.id)?.[0] ?? null, p.partTime);
      if (!past.has(p.id)) return [p.id, overs];
      const weeks = new Map<string, number>();
      for (const d of past.get(p.id)!)
        if (hasHourLimits(d.regime)) weeks.set(mondayOf(d.date), (weeks.get(mondayOf(d.date)) ?? 0) + d.minutes);
      const average = averageOvers(p.birthDate, p.done, weeks);
      if (!p.partTime.size) return [p.id, [...overs, ...average]];
      for (const d of p.done)
        if (hasHourLimits(d.regime)) weeks.set(mondayOf(d.date), (weeks.get(mondayOf(d.date)) ?? 0) + d.minutes);
      const habit = partTimeHabit(p.contracts, weeks, [...new Set(p.done.map((d) => mondayOf(d.date)))]);
      return [p.id, [...overs, ...average, ...(habit ? [habit] : [])]];
    }),
  );
}
