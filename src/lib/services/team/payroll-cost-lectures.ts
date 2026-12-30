/** Coût de la paie estimé : les lignes de la base dont le calcul a besoin, sur les semaines entières de la période. */
import { allFor } from "@/lib/db/concurrency";
import { and, asc, eq, gte, inArray, isNotNull, lte, notInArray, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext } from "@/lib/auth/permissions";
import { type Period } from "@/lib/finance";
import { convertir } from "@/lib/web/souffleur";
import { type DayClockEvent } from "@/lib/team/day-hours";

/** Colonnes lues pour le calcul (test de charge 20 restaurants) : un an de pointages et de shifts sans les colonnes inutiles. */
const shiftCols = () => {
  const s = schema.shifts;
  return {
    establishmentId: s.establishmentId,
    employeeId: s.employeeId,
    team: s.team,
    date: s.date,
    startTime: s.startTime,
    endTime: s.endTime,
    breakMinutes: s.breakMinutes,
    actualStart: s.actualStart,
    actualEnd: s.actualEnd,
    actualBreakMinutes: s.actualBreakMinutes,
    noShow: s.noShow,
    validatedAt: s.validatedAt,
    meals: s.meals,
  };
};
/**
 * Pointages d'une période, une ligne par salarié et par jour (PERF, audit vitesse 23/12/2026) : un restaurant de vingt
 * personnes a 20 000 pointages par an ; regroupés par la base, il reste 6 000 lignes à transporter et à lire. L'heure est
 * transmise en millisecondes, la précision d'une `Date` JavaScript.
 */
export async function clockEventsByDay(
  dbx: DB,
  where: SQL | undefined,
): Promise<{ establishmentId: string; employeeId: string; day: string; events: DayClockEvent[] }[]> {
  const c = schema.clockEvents;
  const rows = await dbx
    .select({
      establishmentId: c.establishmentId,
      employeeId: c.employeeId,
      day: c.day,
      packed: sql<string>`string_agg(floor(extract(epoch from ${c.at}) * 1000)::bigint || ',' || ${c.kind} || ',' || ${c.status}, ';' order by ${c.at})`,
    })
    .from(c)
    .where(where)
    .groupBy(c.establishmentId, c.employeeId, c.day)
    .orderBy(sql`min(${c.at})`);
  return convertir(rows, ({ packed, ...r }) => ({
    ...r,
    events: packed.split(";").map((e) => {
      const [ms, kind, status] = e.split(",") as [string, string, string];
      return { at: new Date(Number(ms)), kind, status };
    }),
  }));
}

/** Chaque requête filtre l'organisation ; les droits sont déjà vérifiés par l'appelant. */
export async function lireCoutPaie(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  wide: Period,
  dbx: DB,
) {
  const s = schema.shifts,
    w = schema.planningWeeks,
    c = schema.clockEvents,
    p = schema.payrollParameters,
    b = schema.payrollBonuses;
  const [shifts, weeks, events, params, bonuses] = await allFor(dbx, [
    () =>
      dbx
        .select(shiftCols())
        .from(s)
        .where(
          and(
            eq(s.organizationId, ctx.organizationId),
            inArray(s.establishmentId, establishmentIds),
            isNotNull(s.employeeId),
            expectedShift(),
            gte(s.date, wide.from),
            lte(s.date, wide.to),
          ),
        ),
    () =>
      dbx
        .select({ establishmentId: w.establishmentId, weekStart: w.weekStart, teams: w.publishedTeams })
        .from(w)
        .where(
          and(
            eq(w.organizationId, ctx.organizationId),
            inArray(w.establishmentId, establishmentIds),
            gte(w.weekStart, wide.from),
            lte(w.weekStart, wide.to),
            isNotNull(w.publishedAt),
          ),
        ),
    () =>
      clockEventsByDay(
        dbx,
        and(
          eq(c.organizationId, ctx.organizationId),
          inArray(c.establishmentId, establishmentIds),
          gte(c.day, wide.from),
          lte(c.day, wide.to),
          inArray(c.status, ["ok", "a_valider"]),
        ),
      ),
    () =>
      dbx
        .select()
        .from(p)
        .where(
          and(
            eq(p.organizationId, ctx.organizationId),
            inArray(p.establishmentId, establishmentIds),
            lte(p.effectiveFrom, period.to),
          ),
        ),
    () =>
      dbx
        .select({
          establishmentId: b.establishmentId,
          employeeId: b.employeeId,
          date: b.date,
          amountGross: b.amountGross,
        })
        .from(b)
        .where(
          and(
            eq(b.organizationId, ctx.organizationId),
            inArray(b.establishmentId, establishmentIds),
            gte(b.date, period.from),
            lte(b.date, period.to),
          ),
        ),
  ]);
  const ids = [
    ...new Set([
      ...shifts.map((x) => x.employeeId!),
      ...events.map((e) => e.employeeId),
      ...bonuses.map((x) => x.employeeId),
    ]),
  ];
  // FIN-006 : la règle « le réel d'un site prime sur le planning d'un autre » doit voir les heures réelles des mêmes
  // salariés dans TOUS les établissements de l'organisation, sinon un site seul compte un planning que le groupe écarte
  // (Σ établissements ≠ groupe). Ces lignes ne servent qu'à ce test : elles ne sont jamais chiffrées ni renvoyées.
  const [otherShifts, otherEvents] = ids.length
    ? await allFor(dbx, [
        () =>
          dbx
            .select(shiftCols())
            .from(s)
            .where(
              and(
                eq(s.organizationId, ctx.organizationId),
                notInArray(s.establishmentId, establishmentIds),
                inArray(s.employeeId, ids),
                expectedShift(),
                gte(s.date, wide.from),
                lte(s.date, wide.to),
              ),
            ),
        () =>
          clockEventsByDay(
            dbx,
            and(
              eq(c.organizationId, ctx.organizationId),
              notInArray(c.establishmentId, establishmentIds),
              inArray(c.employeeId, ids),
              gte(c.day, wide.from),
              lte(c.day, wide.to),
              inArray(c.status, ["ok", "a_valider"]),
            ),
          ),
      ])
    : [[], []];
  const [contracts, people, leaveDays, companies] = ids.length
    ? await allFor(dbx, [
        () =>
          dbx
            .select()
            .from(schema.employeeContracts)
            .where(
              and(
                eq(schema.employeeContracts.organizationId, ctx.organizationId),
                inArray(schema.employeeContracts.employeeId, ids),
                lte(schema.employeeContracts.startDate, wide.to),
              ),
            )
            .orderBy(asc(schema.employeeContracts.startDate)),
        () =>
          dbx
            .select({
              id: schema.employees.id,
              firstName: schema.employees.firstName,
              lastName: schema.employees.lastName,
              birthName: schema.employees.birthName,
            })
            .from(schema.employees)
            .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids))),
        () =>
          dbx
            .select({
              employeeId: schema.planningAbsences.employeeId,
              date: schema.planningAbsences.date,
              part: schema.planningAbsences.part,
            })
            .from(schema.planningAbsences)
            .where(
              and(
                eq(schema.planningAbsences.organizationId, ctx.organizationId),
                inArray(schema.planningAbsences.employeeId, ids),
                eq(schema.planningAbsences.kind, "conge_paye"),
                gte(schema.planningAbsences.date, wide.from),
                lte(schema.planningAbsences.date, wide.to),
                absenceWhileEmployed(),
              ),
            ),
        () =>
          dbx
            .select({ id: schema.establishments.id, companyId: schema.establishments.companyId })
            .from(schema.establishments)
            .where(eq(schema.establishments.organizationId, ctx.organizationId)),
      ])
    : [[], [], [], []];
  return { shifts, weeks, events, params, bonuses, otherShifts, otherEvents, contracts, people, leaveDays, companies };
}
export type LignesCoutPaie = Awaited<ReturnType<typeof lireCoutPaie>>;
