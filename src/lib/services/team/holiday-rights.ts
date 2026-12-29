/**
 * Jours fériés dus et repos du travail de nuit (HCR art. 11 et 12, C02-229) : heures lues comme la paie (validées, sinon pointées,
 * sinon prévues), dans tous les restaurants de la société. Lecture seule ; règles dans `lib/team/holiday-rights.ts`.
 */
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { chooseDayMinutes, dayNightMinutes } from "@/lib/team/day-hours";
import {
  hcrHolidays,
  holidayCatchUpEnd,
  holidayYears,
  isNightWorker,
  NIGHT_LOOKBACK_DAYS,
  nightYear,
  type HolidayYear,
  type NightYear,
} from "@/lib/team/holiday-rights";
import { dayHalves, onDayRate } from "@/lib/team/day-rate";
import { nightChangesVisit } from "@/lib/team/medical-visit";
import { addDays, mondayOf, weekDates } from "@/lib/team/planning";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { myEmployee } from "@/lib/services/team/my-employee";
import { todayParis } from "@/lib/services/team/employee-commun";
import { allFor } from "@/lib/db/concurrency";

type Contract = Pick<
  typeof schema.employeeContracts.$inferSelect,
  "employeeId" | "kind" | "startDate" | "endDate" | "weeklyHours" | "cddReason"
>;
type Absence = Pick<typeof schema.planningAbsences.$inferSelect, "employeeId" | "date" | "kind" | "part">;

/** Services et pointages passés de ces salariés : les jours donnés, ou tout depuis `from`. */
export async function workedDays(
  ctx: AccessContext,
  ids: string[],
  today: string,
  days: string[] | { from: string },
  dbx: DB,
) {
  const S = schema.shifts,
    E = schema.clockEvents;
  const [shifts, events] = await Promise.all([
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
          eq(S.organizationId, ctx.organizationId),
          inArray(S.employeeId, ids),
          expectedShift(),
          lt(S.date, today),
          Array.isArray(days) ? inArray(S.date, days) : gte(S.date, days.from),
        ),
      ),
    dbx
      .select({
        employeeId: E.employeeId,
        establishmentId: E.establishmentId,
        date: E.day,
        kind: E.kind,
        at: E.at,
        status: E.status,
      })
      .from(E)
      .where(
        and(
          eq(E.organizationId, ctx.organizationId),
          inArray(E.employeeId, ids),
          lt(E.day, today),
          Array.isArray(days) ? inArray(E.day, days) : gte(E.day, days.from),
        ),
      )
      .orderBy(asc(E.at)),
  ]);
  // Un salarié prêté : chaque restaurant compte ses propres heures, puis le jour les additionne, comme la paie.
  const cells = new Map<
    string,
    { id: string; date: string; shifts: (typeof shifts)[number][]; events: (typeof events)[number][] }
  >();
  const cell = (r: { employeeId: string | null; establishmentId: string; date: string }) => {
    const k = `${r.employeeId}|${r.date}|${r.establishmentId}`;
    let c = cells.get(k);
    if (!c) cells.set(k, (c = { id: r.employeeId!, date: r.date, shifts: [], events: [] }));
    return c;
  };
  for (const s of shifts) cell(s).shifts.push(s);
  for (const e of events) cell(e).events.push(e);
  const out = new Map<string, Map<string, { minutes: number; nightMin: number }>>();
  for (const c of cells.values()) {
    const h = chooseDayMinutes(c.shifts, c.events, { plannedFallback: "any" });
    const mine = out.get(c.id) ?? new Map<string, { minutes: number; nightMin: number }>();
    const was = mine.get(c.date) ?? { minutes: 0, nightMin: 0 };
    mine.set(c.date, {
      minutes: was.minutes + h.minutes,
      nightMin: was.nightMin + dayNightMinutes(c.shifts, c.events, h),
    });
    out.set(c.id, mine);
  }
  return out;
}

const byEmployee = <T extends { employeeId: string }>(rows: readonly T[]) => {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.employeeId, [...(out.get(r.employeeId) ?? []), r]);
  return out;
};

/** Fériés de l'année et de la précédente, par salarié. Seules les semaines des jours fériés sont lues. */
export async function holidayRights(
  ctx: AccessContext,
  contracts: readonly Contract[],
  absences: readonly Absence[],
  today: string,
  dbx: DB,
): Promise<Map<string, { previous: HolidayYear; current: HolidayYear }>> {
  assertPermission(ctx, "team.view");
  return holidaysOf(ctx, contracts, absences, today, dbx);
}

async function holidaysOf(
  ctx: AccessContext,
  contracts: readonly Contract[],
  absences: readonly Absence[],
  today: string,
  dbx: DB,
): Promise<Map<string, { previous: HolidayYear; current: HolidayYear }>> {
  const contractsOf = byEmployee(contracts),
    absencesOf = byEmployee(absences);
  const ids = [...contractsOf.keys()];
  if (!ids.length) return new Map();
  const y = Number(today.slice(0, 4));
  const days = [...hcrHolidays(y - 1), ...hcrHolidays(y)]
    .filter((h) => h.date < today)
    .flatMap((h) => weekDates(mondayOf(h.date)));
  const hours = await workedDays(ctx, ids, today, [...new Set(days)], dbx);
  return new Map(
    ids.map((id) => {
      const mine = [...(hours.get(id) ?? [])],
        own = absencesOf.get(id) ?? [];
      return [
        id,
        holidayYears({
          contracts: contractsOf.get(id)!,
          absences: own,
          worked: new Set(mine.filter(([, h]) => h.minutes > 0).map(([d]) => d)),
          missed: new Set(mine.filter(([, h]) => h.minutes <= 0).map(([d]) => d)),
          plannedWeeks: new Set([...mine.map(([d]) => d), ...own.map((a) => a.date)].map(mondayOf)),
          today,
        }),
      ] as const;
    }),
  );
}

/** Heures de nuit de l'année d'un salarié et repos gagné. */
export async function nightRights(
  ctx: AccessContext,
  employeeId: string,
  contracts: readonly Contract[],
  absences: readonly Absence[],
  today: string,
  dbx: DB,
): Promise<NightYear> {
  assertPermission(ctx, "team.view");
  return nightsOf(ctx, employeeId, contracts, absences, today, dbx);
}

async function nightsOf(
  ctx: AccessContext,
  employeeId: string,
  contracts: readonly Contract[],
  absences: readonly Absence[],
  today: string,
  dbx: DB,
  year = Number(today.slice(0, 4)),
): Promise<NightYear> {
  const hours = await workedDays(ctx, [employeeId], today, { from: `${year}-01-01` }, dbx);
  return nightYear({
    days: [...(hours.get(employeeId) ?? [])].map(([date, h]) => ({ date, ...h })),
    contracts,
    absences,
    today,
    year,
  });
}

/** Repos d'un travailleur de nuit sur une année civile. */
type MyNight = { year: number; restMin: number; flat: boolean; takenHalves: number };
export interface MyHolidayRights {
  /** Années avec un férié travaillé : l'année en cours, et la précédente tant qu'elle se récupère. */
  holidays: { year: number; worked: number; takenHalves: number; until: string }[];
  /** Repos gagné par un travailleur de nuit cette année ; null pour les autres. */
  night: MyNight | null;
  /** Le même compte pour l'année d'avant, jusqu'au 30 juin : au 1er janvier, le repos gagné s'effaçait de l'écran (tour 191). */
  nightBefore: MyNight | null;
}

/**
 * Fériés travaillés et repos de nuit du salarié connecté (tour 169), mêmes comptes que sa fiche congés chez le responsable. Des
 * faits, jamais « il vous reste » : ALTAIR ne sait pas ce qui a déjà été payé sur un bulletin.
 */
export async function myHolidayRights(
  ctx: AccessContext,
  opts: { today?: string } = {},
  dbx: DB = defaultDb,
): Promise<MyHolidayRights | null> {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const today = opts.today ?? todayParis();
  const C = schema.employeeContracts,
    A = schema.planningAbsences;
  const [contracts, absences] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(C)
        .where(and(eq(C.organizationId, ctx.organizationId), eq(C.employeeId, me.id))),
    () =>
      dbx
        .select({ employeeId: A.employeeId, date: A.date, kind: A.kind, part: A.part })
        .from(A)
        .where(
          and(
            eq(A.organizationId, ctx.organizationId),
            eq(A.employeeId, me.id),
            gte(A.date, `${Number(today.slice(0, 4)) - 1}-01-01`),
            absenceWhileEmployed(),
          ),
        ),
  ]);
  const year = Number(today.slice(0, 4));
  const [all, night, before] = await allFor(dbx, [
    () => holidaysOf(ctx, contracts, absences, today, dbx),
    () => nightsOf(ctx, me.id, contracts, absences, today, dbx),
    async () =>
      today <= holidayCatchUpEnd(year - 1) ? nightsOf(ctx, me.id, contracts, absences, today, dbx, year - 1) : null,
  ]);
  const mine = (n: NightYear | null): MyNight | null =>
    n?.nightWorker ? { year: n.year, restMin: n.restMin, flat: n.flat, takenHalves: n.takenHalves } : null;
  const y = all.get(me.id);
  return {
    holidays: [y?.current, y?.previous].flatMap((h) =>
      h && h.worked > 0 && today <= holidayCatchUpEnd(h.year)
        ? [{ year: h.year, worked: h.worked, takenHalves: h.takenHalves, until: holidayCatchUpEnd(h.year) }]
        : [],
    ),
    night: mine(night),
    nightBefore: mine(before),
  };
}

/**
 * Travailleurs de nuit parmi ces salariés, pour l'échéance de leur visite médicale (C02-265). Leurs heures ne sont lues que si la
 * réponse peut changer cette échéance, avant `before` quand il est donné.
 */
export async function nightWorkersForVisits(
  ctx: AccessContext,
  people: readonly Pick<
    typeof schema.employees.$inferSelect,
    "id" | "medicalVisitDate" | "reinforcedMedical" | "disability"
  >[],
  today: string,
  before?: string,
  dbx: DB = defaultDb,
): Promise<ReadonlySet<string>> {
  assertPermission(ctx, "team.sensitive");
  const ids = people
    .filter((e) =>
      nightChangesVisit(
        { last: e.medicalVisitDate, reinforced: e.reinforcedMedical, disability: e.disability },
        before,
      ),
    )
    .map((e) => e.id);
  if (!ids.length) return new Set();
  const hours = await workedDays(ctx, ids, today, { from: addDays(today, -NIGHT_LOOKBACK_DAYS) }, dbx);
  return new Set(
    ids.filter((id) =>
      isNightWorker(
        [...(hours.get(id) ?? [])].map(([date, h]) => ({ date, ...h })),
        today,
      ),
    ),
  );
}

/** Demi-journées travaillées depuis le 1er janvier par ceux qui sont au forfait en jours aujourd'hui (C02-269). */
export async function dayRateYear(
  ctx: AccessContext,
  contracts: readonly (Contract & { timeMeasure: string })[],
  absences: readonly Absence[],
  today: string,
  dbx: DB,
): Promise<ReadonlyMap<string, number>> {
  assertPermission(ctx, "team.view");
  const own = byEmployee(contracts);
  const ids = [...own.keys()].filter((id) => onDayRate(own.get(id)!, today));
  if (!ids.length) return new Map();
  const halfAbsent = new Set(absences.filter((a) => a.part !== "journee").map((a) => `${a.employeeId}|${a.date}`));
  const hours = await workedDays(ctx, ids, today, { from: `${today.slice(0, 4)}-01-01` }, dbx);
  return new Map(
    ids.map((id) => [
      id,
      [...(hours.get(id) ?? [])]
        .filter(([day, h]) => h.minutes > 0 && onDayRate(own.get(id)!, day))
        .reduce((n, [day]) => n + dayHalves(halfAbsent.has(`${id}|${day}`)), 0),
    ]),
  );
}
