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
import { expectedShift } from "@/lib/services/team/expected-shifts";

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
  const hours = await workedDays(ctx, [employeeId], today, { from: `${today.slice(0, 4)}-01-01` }, dbx);
  return nightYear({
    days: [...(hours.get(employeeId) ?? [])].map(([date, h]) => ({ date, ...h })),
    contracts,
    absences,
    today,
  });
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
