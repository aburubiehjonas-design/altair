/** Semaine du planning : lectures en base (salariés, services, absences, historique). Voir `planning-semaine.ts`. */
import { parAffichage } from "@/lib/cache/par-affichage";
import { ordreNom } from "@/lib/db/contient";
import { LectureParPortee } from "@/lib/cache/empreinte";
import { allFor } from "@/lib/db/concurrency";
import { type AnyColumn, asc, sql, and, eq, gte, lte, inArray, isNotNull, not, or, ne, isNull } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, canAccessEstablishment } from "@/lib/auth/permissions";
import { addDays, workedMinutes, dstWeekendDays } from "@/lib/team/planning";
import { sansFichiers } from "@/lib/db/sans-fichiers";

const empOrder = [
  asc(schema.employees.team),
  asc(ordreNom(schema.employees.lastName)),
  asc(ordreNom(schema.employees.firstName)),
];

/**
 * Veille et lendemain de la semaine : repos de 11 h de chaque côté (C02-026). Toute la société : l'accueil, qui lit la semaine de
 * chaque restaurant, le demandait autant de fois qu'il y a de restaurants (C12-318). Ligne partagée dans la page : ne pas la modifier.
 */
const bordsDeSemaine = (ctx: AccessContext, monday: string, dbx: DB) =>
  parAffichage(dbx, ["bords de semaine", ctx.organizationId, monday], async () =>
    dbx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          inArray(schema.shifts.date, [addDays(monday, -1), addDays(monday, 7)]),
        ),
      ),
  );

/**
 * Services d'un salarié absent : affichés avec leur alerte, mais pas comptés (C02-048). Veille, lendemain et autres restaurants
 * compris : les alertes de durée et de repos les lisent aussi (C02-057).
 */
const servicesAbsents = (ctx: AccessContext, monday: string, dbx: DB) =>
  parAffichage(dbx, ["services absents", ctx.organizationId, monday], async () =>
    dbx
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          gte(schema.shifts.date, addDays(monday, -1)),
          lte(schema.shifts.date, addDays(monday, 7)),
          not(expectedShift()),
        ),
      ),
  );

export async function lireSemaine(ctx: AccessContext, establishmentId: string, monday: string, dbx: DB) {
  const sunday = addDays(monday, 6);
  const [localEmps, shiftRows, edgeShifts, [week], idleRows] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            eq(schema.employees.establishmentId, establishmentId),
          ),
        )
        .orderBy(...empOrder),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            eq(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        )
        .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    () => bordsDeSemaine(ctx, monday, dbx),
    () =>
      dbx
        .select({
          ...sansFichiers(schema.planningWeeks),
          hasPdf: sql<boolean>`${schema.planningWeeks.publishedPdf} is not null`,
        })
        .from(schema.planningWeeks)
        .where(
          and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
        ),
    () => servicesAbsents(ctx, monday, dbx),
  ]);
  const idleShifts = new Set(idleRows.map((x) => x.id));
  const noteRows = await dbx
    .select()
    .from(schema.planningDayNotes)
    .where(
      and(
        eq(schema.planningDayNotes.organizationId, ctx.organizationId),
        eq(schema.planningDayNotes.establishmentId, establishmentId),
        gte(schema.planningDayNotes.date, monday),
        lte(schema.planningDayNotes.date, sunday),
      ),
    );
  // Un salarié muté depuis garde ici ses shifts de cet établissement : on le recharge par ses shifts.
  const localIds = new Set(localEmps.map((e) => e.id));
  const movedIds = [
    ...new Set(shiftRows.flatMap((s) => (s.employeeId && !localIds.has(s.employeeId) ? [s.employeeId] : []))),
  ];
  const emps = movedIds.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            or(eq(schema.employees.establishmentId, establishmentId), inArray(schema.employees.id, movedIds)),
          ),
        )
        .orderBy(...empOrder)
    : localEmps;
  const empIds = emps.map((e) => e.id);
  const [contracts, allAbsences] = empIds.length
    ? await allFor(dbx, [
        () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, empIds)),
        () =>
          dbx
            .select()
            .from(schema.planningAbsences)
            .where(
              and(
                inArray(schema.planningAbsences.employeeId, empIds),
                gte(schema.planningAbsences.date, monday),
                lte(schema.planningAbsences.date, sunday),
              ),
            ),
      ])
    : [[], []];
  return { shiftRows, edgeShifts, week, idleShifts, noteRows, emps, contracts, allAbsences };
}
export type LecturesSemaine = Awaited<ReturnType<typeof lireSemaine>>;

/** Minutes des 11 semaines avant `monday`, gardées par salarié tant que rien n'y a changé (vitesse, tour 29). */
const WEEKS_BEFORE = new LectureParPortee<readonly number[]>(
  ["shifts", "clock_events", "planning_absences"],
  6000,
  true,
);

async function weeksBefore(ctx: AccessContext, ids: string[], monday: string, dbx: DB) {
  // Minutes par salarié et par semaine, calculées en un seul passage (et non 11 parcours de l'historique par salarié).
  const weeklyMinutes = new Map(ids.map((id) => [id, Array<number>(11).fill(0)]));
  if (!ids.length) return weeklyMinutes;
  // Shifts de même horaire d'une même semaine regroupés par la base (lot 10) : une ligne avec leur nombre au lieu d'une par
  // shift. Les jours de changement d'heure restent seuls : leur durée réelle dépend de la date.
  const H = schema.shifts,
    histFrom = addDays(monday, -77),
    histTo = addDays(monday, -1);
  const dst = dstWeekendDays(histFrom, histTo);
  const histWeek = sql`date_trunc('week', ${H.date})`,
    // Service validé : ses heures réelles, comme à la paie ; « non venu » n'est pas du temps de travail (C02-288).
    real = (actual: AnyColumn, planned: AnyColumn) =>
      sql`case when ${H.validatedAt} is null then ${planned} else coalesce(${actual}, ${planned}) end`,
    startTime = real(H.actualStart, H.startTime),
    endTime = real(H.actualEnd, H.endTime),
    breakMinutes = real(H.actualBreakMinutes, H.breakMinutes),
    dstDay = dst.length ? sql`case when ${inArray(H.date, dst)} then ${H.date} end` : sql`null::date`;
  const history = await dbx
    .select({
      employeeId: H.employeeId,
      date: sql<string>`min(${H.date})::text`,
      startTime: sql<string>`${startTime}`,
      endTime: sql<string>`${endTime}`,
      breakMinutes: sql<number>`${breakMinutes}`,
      count: sql<number>`count(*)::int`,
    })
    .from(H)
    .where(
      and(
        eq(H.organizationId, ctx.organizationId),
        inArray(H.employeeId, ids),
        expectedShift(),
        not(and(H.noShow, isNotNull(H.validatedAt))!),
        gte(H.date, histFrom),
        lte(H.date, histTo),
      ),
    )
    .groupBy(H.employeeId, histWeek, startTime, endTime, breakMinutes, dstDay);
  const weekStarts = Array.from({ length: 11 }, (_, i) => addDays(monday, -77 + i * 7));
  for (const h of history) {
    const i = weekStarts.findLastIndex((w) => h.date >= w);
    if (h.employeeId && i >= 0) weeklyMinutes.get(h.employeeId)![i]! += workedMinutes(h) * h.count;
  }
  return weeklyMinutes;
}

/** Moyenne sur 12 semaines (RH-001) : 11 semaines précédentes, heures validées sinon prévues, tous établissements de l'organisation. */
export async function semainesAvant(ctx: AccessContext, monday: string, rowIds: string[], dbx: DB) {
  const weeklyMinutes = await WEEKS_BEFORE.lire(dbx, ctx.organizationId, monday, rowIds, (ids) =>
    weeksBefore(ctx, ids, monday, dbx),
  );
  return (id: string) => weeklyMinutes.get(id) ?? Array<number>(11).fill(0);
}

/**
 * RH-13 (v0.542) : un salarié prêté à un autre restaurant de l'organisation : ses shifts de la semaine là-bas comptent
 * aussi pour les alertes (48 h, 11 h 30 par jour, chevauchement), comme pour la paie.
 */
export async function servicesAilleurs(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  rowIds: string[],
  dbx: DB,
) {
  const sunday = addDays(monday, 6);
  return rowIds.length
    ? await dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, rowIds),
            ne(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        )
    : [];
}

/** A-15 (v0.559) : disponibilités déclarées, rappelées quand un shift tombe dessus. */
export async function indisponibilites(ctx: AccessContext, rowIds: string[], dbx: DB) {
  const AV = schema.employeeAvailabilities;
  return rowIds.length
    ? await dbx
        .select({
          employeeId: AV.employeeId,
          weekday: AV.weekday,
          status: AV.status,
          fromTime: AV.fromTime,
          toTime: AV.toTime,
          note: AV.note,
        })
        .from(AV)
        .where(
          and(eq(AV.organizationId, ctx.organizationId), inArray(AV.employeeId, rowIds), ne(AV.status, "disponible")),
        )
    : [];
}

/** Audit RH v0.631 (P1-3) : salariés des autres établissements de la même société, qu'on peut prêter à celui-ci. */
export async function salariesPretables(
  ctx: AccessContext,
  establishmentId: string,
  rowSet: ReadonlySet<string>,
  dbx: DB,
) {
  const E = schema.establishments;
  const [here] = await dbx.select({ companyId: E.companyId }).from(E).where(eq(E.id, establishmentId));
  return here
    ? (
        await dbx
          .select({
            id: schema.employees.id,
            firstName: schema.employees.firstName,
            lastName: schema.employees.lastName,
            team: schema.employees.team,
            establishmentName: E.name,
          })
          .from(schema.employees)
          .innerJoin(E, eq(E.id, schema.employees.establishmentId))
          .where(
            and(
              eq(schema.employees.organizationId, ctx.organizationId),
              eq(E.companyId, here.companyId),
              ne(schema.employees.establishmentId, establishmentId),
              isNull(schema.employees.archivedAt),
            ),
          )
          .orderBy(...empOrder)
      ).filter((x) => !rowSet.has(x.id))
    : [];
}

/** Noms des restaurants de ces shifts, s'il y en a plusieurs ; « autre restaurant » hors du périmètre du compte. */
export async function nomsDesRestaurants(
  ctx: AccessContext,
  shifts: readonly { establishmentId: string }[],
  dbx: DB,
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(shifts.map((s) => s.establishmentId))];
  if (ids.length < 2) return new Map();
  const E = schema.establishments;
  const rows = await dbx.select({ id: E.id, name: E.name }).from(E).where(inArray(E.id, ids));
  return new Map(rows.map((e) => [e.id, canAccessEstablishment(ctx, e.id) ? e.name : "autre restaurant"]));
}
