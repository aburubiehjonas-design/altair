/**
 * Préparation de la paie du mois, par établissement : pour chaque salarié, heures travaillées (shift validé,
 * sinon pointage, sinon planning à défaut, signalé), heures complémentaires et supplémentaires par tranche HCR,
 * repas pris sur place, absences par motif, pointages à valider. Export CSV pour le cabinet de paie.
 * Ce n'est pas un bulletin : les montants ne sont pas calculés ici.
 */
import { groupBy } from "@/lib/cache/memo";
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { establishmentStaff } from "@/lib/services/team/employee-homes";
import { restRules } from "@/lib/services/team/rest-settings";
import { absenceWhileEmployed, expectedShift, halfAbsent } from "@/lib/services/team/expected-shifts";
import { assertPayrollRead, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { payrollSpan } from "@/lib/team/payroll-span";
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import { isActiveOn } from "@/lib/team/hr";
import {
  type DoneDay,
  type LegalOver,
  doneBounds,
  legalOvers,
  mergeBounds,
  workRegime,
} from "@/lib/team/heures-legales";
import { ABSENCE_KINDS, addDays, weekDates } from "@/lib/team/planning";
import {
  absentButClocked,
  chooseDayMinutes,
  dayMeals,
  dayMinutesAfterMidnight,
  dayNightMinutes,
} from "@/lib/team/day-hours";
import { departmentOf, publicHolidayOn } from "@/lib/forecast/calendar";
import { serviceDay } from "@/lib/team/clock";
import {
  EMPTY_SPLIT,
  addSplits,
  mondaysOfMonth,
  paidLeaveThresholdMinutes,
  contractualWeekSplit,
  splitWeek,
  splitBeyondContract,
  splitWeekAcross,
  splitWithRest,
  subSplits,
  type WeekSplit,
} from "@/lib/team/payroll";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class PayrollError extends DomainError {}
/** Dernier jour d'un mois « AAAA-MM ». */
const lastDayOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
};
const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();

export type PayrollRow = {
  employee: { id: string; name: string; team: string };
  contract: { kind: string; weeklyHours: string | null } | null;
  workedMin: number;
  plannedMin: number;
  /**
   * Jours comptés : shift validé, pointage, planning (à défaut, non confirmé). `plannedPast` : jours d'après le planning
   * déjà passés (seuls ceux-là sont « non confirmés » ; un jour à venir n'a pas encore pu être pointé, audit RH 21/12 RH-05).
   */
  days: { validated: number; clock: number; planned: number; plannedPast: number; firstPlannedPast?: string };
  /** Minutes prévues au planning pour les jours à venir (aujourd'hui compris), déjà dans `workedMin` (RH-05). */
  upcomingMin: number;
  /** Minutes travaillées entre 22 h et 7 h (période de nuit HCR, RH-02). */
  nightMin: number;
  /**
   * Jours fériés travaillés (RH-02) : date, nom du jour, minutes. Les heures suivent la journée où le service commence ;
   * `afterMidnight` : minutes qui tombent le lendemain au calendrier. `eve` : service de la veille fini le jour férié
   * (nuit du 31 décembre), donné à part pour que le cabinet décide.
   */
  holidays: { date: string; label: string; minutes: number; afterMidnight?: number; eve?: string }[];
  split: WeekSplit;
  /**
   * Part de `split` prévue au contrat et déjà payée dans le salaire mensuel (39 h : 36e à 39e heure, RHP-01, v0.596).
   * Les vraies heures supplémentaires à ajouter au bulletin sont `split − contractOt`.
   */
  contractOt: WeekSplit;
  /** Congés payés des semaines du mois comptés dans le seuil des heures supplémentaires (ni travaillés, ni payés ici, C02-001). */
  leaveThresholdMin: number;
  /** Heures sup converties en repos (réglage des congés) : hors des colonnes payées (RH-02). */
  restMin: number;
  /** Repos équivalent majoré de ces heures (PEO-09). */
  restCreditMin: number;
  /** Minutes faites les mêmes semaines dans d'autres établissements de la même société (comptées pour les majorations, FIN-012). */
  elsewhereMin: number;
  /** Heures planifiées mais ni validées ni pointées dans un autre établissement de la même société : non comptées dans le seuil, signalées. */
  elsewherePendingMin: number;
  /**
   * true : un autre établissement de la société est hors du périmètre de l'utilisateur ; ses heures comptent pour le seuil
   * des heures supplémentaires mais ne sont pas affichées (elsewhereMin et elsewherePendingMin valent alors 0).
   */
  elsewhereHidden: boolean;
  meals: number;
  noShows: number;
  absences: Record<string, number>;
  /** Dates de chaque absence, par motif (RH-04) : le cabinet en a besoin pour les indemnités et la carence. */
  absenceDates: Record<string, string[]>;
  pendingClock: number;
  /** Jours avec une arrivée pointée sans départ, non validés (RH-16) : heures non comptées, à corriger. */
  incompleteDays: string[];
  /** Jours validés « non venu » avec une arrivée pointée : 0 heure comptée, à trancher (C02-152). */
  absentClocked: string[];
  /** Jours comptés d'après le planning alors que le salarié est absent une partie du service : heures à vérifier (CA02-10). */
  halfAbsentDays: string[];
  /** Lundis des semaines à deux durées de contrat (avenant en milieu de semaine) avec des heures complémentaires (C02-182). */
  mixedWeeks: string[];
  /** Durées maximales ou repos non respectés dans les heures faites, validées ou pointées (C02-210). */
  legalOvers: LegalOver[];
};

type ToConfirm = {
  name: string;
  plannedPast: number;
  pendingClock: number;
  firstPlannedPast?: string;
  absentClocked?: string[];
};

/**
 * Ce qui reste à confirmer dans les heures du mois : journées passées comptées d'après le planning seul et pointages « à
 * valider », par salarié. Mêmes semaines, mêmes règles et même ordre que `payrollMonth`, sans ses heures supplémentaires,
 * ses congés ni ses contrats : l'accueil ne montre que ces deux nombres (audit vitesse 360°, lot 10).
 */
export async function payrollToConfirm(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  dbx: DB = defaultDb,
): Promise<ToConfirm[]> {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new PayrollError("Mois invalide.");
  const { from, to } = payrollSpan(month);
  const today = serviceDay(new Date());
  const S = schema.shifts,
    C = schema.clockEvents,
    E = schema.employees;
  const [shifts, events] = await allFor(dbx, [
    () =>
      dbx
        .select({
          employeeId: S.employeeId,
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
            eq(S.establishmentId, establishmentId),
            expectedShift(),
            gte(S.date, from),
            lte(S.date, to),
          ),
        ),
    () =>
      dbx
        .select({ employeeId: C.employeeId, day: C.day, kind: C.kind, at: C.at, status: C.status })
        .from(C)
        .where(
          and(
            eq(C.organizationId, ctx.organizationId),
            eq(C.establishmentId, establishmentId),
            gte(C.day, from),
            lte(C.day, to),
          ),
        )
        .orderBy(asc(C.at)),
  ] as const);
  const cell = (employeeId: string, day: string) => `${employeeId}|${day}`;
  const eventsBy = groupBy(events, (e) => cell(e.employeeId, e.day));
  const out = new Map<string, Omit<ToConfirm, "name">>();
  const add = (id: string, plannedPast: number, pendingClock: number) => {
    if (!plannedPast && !pendingClock) return;
    const r = out.get(id) ?? { plannedPast: 0, pendingClock: 0 };
    out.set(id, { ...r, plannedPast: r.plannedPast + plannedPast, pendingClock: r.pendingClock + pendingClock });
  };
  for (const e of events) add(e.employeeId, 0, e.status === "a_valider" ? 1 : 0);
  // Une journée ne compte « d'après le planning » que si elle est passée et a un shift : les autres ne sont pas calculées.
  for (const [k, mine] of groupBy(
    shifts.flatMap((s) => (s.employeeId ? [{ ...s, employeeId: s.employeeId }] : [])),
    (s) => cell(s.employeeId, s.date),
  )) {
    if (!absentButClocked(mine, eventsBy.get(k) ?? [])) continue;
    const { employeeId, date } = mine[0]!;
    const r = out.get(employeeId) ?? { plannedPast: 0, pendingClock: 0 };
    out.set(employeeId, { ...r, absentClocked: [...(r.absentClocked ?? []), date].sort() });
  }
  const past = shifts.flatMap((s) => (s.employeeId && s.date < today ? [{ ...s, employeeId: s.employeeId }] : []));
  for (const [k, mine] of groupBy(past, (s) => cell(s.employeeId, s.date))) {
    const h = chooseDayMinutes(mine, eventsBy.get(k) ?? [], { plannedFallback: "any" });
    if (h.method !== "planning" || h.minutes <= 0) continue;
    const { employeeId, date } = mine[0]!;
    add(employeeId, 1, 0);
    const r = out.get(employeeId)!;
    if (!r.firstPlannedPast || date < r.firstPlannedPast) r.firstPlannedPast = date;
  }
  if (!out.size) return [];
  const people = await dbx
    .select({ id: E.id, team: E.team, firstName: E.firstName, lastName: E.lastName, birthName: E.birthName })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, [...out.keys()])));
  return people
    .map((p) => ({ name: fullName(p), team: p.team, ...out.get(p.id)! }))
    .sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name))
    .map(({ name, plannedPast, pendingClock, firstPlannedPast, absentClocked }) => ({
      name,
      plannedPast,
      pendingClock,
      ...(firstPlannedPast ? { firstPlannedPast } : {}),
      ...(absentClocked ? { absentClocked } : {}),
    }));
}

/** Tableau de préparation de paie d'un mois (« AAAA-MM ») pour un établissement. */
export async function payrollMonth(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  const estRow = await requireEstablishment(ctx, establishmentId, dbx);
  // v0.764 : Vendredi saint et 26 décembre fériés en Alsace-Moselle (département du code postal).
  const department = departmentOf(estRow.postalCode);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new PayrollError("Mois invalide.");
  const mondays = mondaysOfMonth(month);
  // Semaines entières rattachées au mois (lundi dans le mois) : du premier lundi au dimanche suivant le dernier.
  const { from, to } = payrollSpan(month);
  const monthLast = lastDayOf(month);
  // Journée de service en cours : un salarié encore en service n'est pas un oubli.
  const today = serviceDay(new Date());
  const org = eq(schema.shifts.organizationId, ctx.organizationId);
  const [shifts, events, staff, halfRows] = await Promise.all([
    dbx
      .select()
      .from(schema.shifts)
      .where(
        and(
          org,
          eq(schema.shifts.establishmentId, establishmentId),
          expectedShift(),
          gte(schema.shifts.date, from),
          lte(schema.shifts.date, to),
        ),
      ),
    dbx
      .select()
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.organizationId, ctx.organizationId),
          eq(schema.clockEvents.establishmentId, establishmentId),
          gte(schema.clockEvents.day, from),
          lte(schema.clockEvents.day, to),
        ),
      )
      .orderBy(asc(schema.clockEvents.at)),
    establishmentStaff(ctx.organizationId, establishmentId, dbx),
    dbx
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(
        and(
          org,
          eq(schema.shifts.establishmentId, establishmentId),
          gte(schema.shifts.date, from),
          lte(schema.shifts.date, to),
          halfAbsent(),
        ),
      ),
  ]);
  // Après une mutation, chaque absence reste dans l'export du restaurant où le salarié était ce jour-là (CA02-13).
  const absences = staff.employees.length
    ? (
        await dbx
          .select()
          .from(schema.planningAbsences)
          .where(
            and(
              eq(schema.planningAbsences.organizationId, ctx.organizationId),
              inArray(
                schema.planningAbsences.employeeId,
                staff.employees.map((e) => e.id),
              ),
              // RH-04 (v0.542) : absences au mois civil (le cabinet fait les bulletins au mois civil), pas aux semaines.
              gte(schema.planningAbsences.date, `${month}-01`),
              lte(schema.planningAbsences.date, monthLast),
              absenceWhileEmployed(),
            ),
          )
      ).filter((a) => {
        const e = staff.employees.find((x) => x.id === a.employeeId)!;
        return staff.homeAt(e, a.date) === establishmentId;
      })
    : [];
  const employees = staff.employees.filter((e) => staff.homeAt(e, monthLast) === establishmentId);
  const halfAbsentShifts = new Set(halfRows.map((r) => r.id));
  const ids = new Set<string>([
    ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])),
    ...events.map((e) => e.employeeId),
    ...absences.map((a) => a.employeeId),
  ]);
  // Un salarié muté vers un autre établissement en cours de mois garde ses heures ici : on charge aussi les salariés
  // présents dans les shifts / pointages de cet établissement, quel que soit leur rattachement actuel.
  const known = new Set(employees.map((e) => e.id));
  const moved = [...ids].filter((id) => !known.has(id));
  const others = moved.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, moved)))
    : [];
  const people = [...employees.filter((e) => ids.has(e.id) || !e.archivedAt), ...others];
  const contracts = people.length
    ? await dbx
        .select()
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.organizationId, ctx.organizationId),
            inArray(
              schema.employeeContracts.employeeId,
              people.map((p) => p.id),
            ),
            lte(schema.employeeContracts.startDate, to),
          ),
        )
        .orderBy(asc(schema.employeeContracts.startDate))
    : [];

  // FIN-012 : la durée du travail s'apprécie par salarié et par employeur. Les heures des mêmes semaines dans les autres
  // établissements de la même société comptent pour savoir où commencent les heures supplémentaires.
  const [own0] = await dbx
    .select({ companyId: schema.establishments.companyId, hourBank: schema.establishments.hourBank })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, establishmentId)),
    );
  const siblings = own0
    ? (
        await dbx
          .select({ id: schema.establishments.id })
          .from(schema.establishments)
          .where(
            and(
              eq(schema.establishments.organizationId, ctx.organizationId),
              eq(schema.establishments.companyId, own0.companyId),
              ne(schema.establishments.id, establishmentId),
            ),
          )
      ).map((x) => x.id)
    : [];
  const hourBank = own0?.hourBank ?? false;
  // Réglage en vigueur ce mois-là : le changer aujourd'hui ne modifie pas la paie des mois passés (C02-098).
  const overtimeAsRest = (await restRules(ctx.organizationId, dbx)).restOn(establishmentId, month);
  const peopleIds = people.map((p) => p.id);
  const [otherShifts, otherEvents] =
    siblings.length && peopleIds.length
      ? await Promise.all([
          dbx
            .select()
            .from(schema.shifts)
            .where(
              and(
                org,
                inArray(schema.shifts.establishmentId, siblings),
                inArray(schema.shifts.employeeId, peopleIds),
                expectedShift(),
                gte(schema.shifts.date, from),
                lte(schema.shifts.date, to),
              ),
            ),
          dbx
            .select()
            .from(schema.clockEvents)
            .where(
              and(
                eq(schema.clockEvents.organizationId, ctx.organizationId),
                inArray(schema.clockEvents.establishmentId, siblings),
                inArray(schema.clockEvents.employeeId, peopleIds),
                gte(schema.clockEvents.day, from),
                lte(schema.clockEvents.day, to),
              ),
            )
            .orderBy(asc(schema.clockEvents.at)),
        ])
      : [[], []];

  // Audit vitesse du 23/12/2026 : rangés une fois par établissement, salarié et jour (avant : le mois refiltré à chaque case).
  const cell = (est: string, employeeId: string | null, day: string) => `${est}|${employeeId}|${day}`;
  const shiftsBy = groupBy([...shifts, ...otherShifts], (s) => cell(s.establishmentId, s.employeeId, s.date)),
    eventsBy = groupBy([...events, ...otherEvents], (e) => cell(e.establishmentId, e.employeeId, e.day));

  // Congés payés des semaines entières (pas du mois civil) : comptés dans le seuil des heures supplémentaires (C02-001).
  const weekLeave = peopleIds.length
    ? await dbx
        .select({
          employeeId: schema.planningAbsences.employeeId,
          date: schema.planningAbsences.date,
          part: schema.planningAbsences.part,
        })
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, peopleIds),
            eq(schema.planningAbsences.kind, "conge_paye"),
            gte(schema.planningAbsences.date, from),
            lte(schema.planningAbsences.date, to),
            absenceWhileEmployed(),
          ),
        )
    : [];

  // Veille du premier lundi : comptée le mois d'avant, elle dit si le repos avant la reprise est suffisant (C02-216).
  const eveDay = addDays(from, -1);
  // Restaurant hors du périmètre de l'utilisateur : ses heures ne sont montrées nulle part.
  const ownSites = [establishmentId, ...siblings.filter((x) => canAccessEstablishment(ctx, x))];
  const [eveShifts, eveEvents] = peopleIds.length
    ? await Promise.all([
        dbx
          .select()
          .from(schema.shifts)
          .where(
            and(
              org,
              inArray(schema.shifts.establishmentId, ownSites),
              inArray(schema.shifts.employeeId, peopleIds),
              expectedShift(),
              eq(schema.shifts.date, eveDay),
            ),
          ),
        dbx
          .select()
          .from(schema.clockEvents)
          .where(
            and(
              eq(schema.clockEvents.organizationId, ctx.organizationId),
              inArray(schema.clockEvents.establishmentId, ownSites),
              inArray(schema.clockEvents.employeeId, peopleIds),
              eq(schema.clockEvents.day, eveDay),
            ),
          )
          .orderBy(asc(schema.clockEvents.at)),
      ])
    : [[], []];
  /** Journée faite dans un ou plusieurs restaurants : heures validées ou pointées seulement. */
  const doneDay = (
    date: string,
    regime: DoneDay["regime"],
    sites: { shifts: typeof shifts; events: typeof events }[],
  ): DoneDay | null => {
    const parts = sites.flatMap((x) => {
      const h = chooseDayMinutes(x.shifts, x.events, { plannedFallback: "any" });
      return h.minutes > 0 && (h.method === "validated" || h.method === "clock")
        ? [{ minutes: h.minutes, bounds: doneBounds(date, x.shifts, x.events, h.method) }]
        : [];
    });
    return parts.length
      ? {
          date,
          minutes: parts.reduce((t, x) => t + x.minutes, 0),
          bounds: parts.every((x) => x.bounds) ? mergeBounds(parts.map((x) => x.bounds!)) : null,
          regime,
        }
      : null;
  };

  const rows: PayrollRow[] = people
    .map((p) => {
      const own = contracts.filter((x) => x.employeeId === p.id);
      // Contrat affiché : le dernier en cours sur la période. Le seuil des heures complémentaires est, lui, pris semaine par semaine (avenant en cours de mois).
      const c = own.filter((x) => !x.endDate || x.endDate >= from).at(-1) ?? null;
      const row: PayrollRow = {
        employee: { id: p.id, name: fullName(p), team: p.team },
        contract: c ? { kind: c.kind, weeklyHours: c.weeklyHours } : null,
        workedMin: 0,
        plannedMin: 0,
        days: { validated: 0, clock: 0, planned: 0, plannedPast: 0 },
        upcomingMin: 0,
        nightMin: 0,
        holidays: [],
        split: EMPTY_SPLIT,
        contractOt: EMPTY_SPLIT,
        leaveThresholdMin: 0,
        restMin: 0,
        restCreditMin: 0,
        elsewhereMin: 0,
        elsewherePendingMin: 0,
        elsewhereHidden: false,
        meals: 0,
        noShows: 0,
        absences: {},
        absenceDates: {},
        pendingClock: 0,
        incompleteDays: [],
        absentClocked: [],
        halfAbsentDays: [],
        mixedWeeks: [],
        legalOvers: [],
      };
      const done: DoneDay[] = [];
      for (const monday of mondays) {
        const sunday = addDays(monday, 6);
        const wc = own.filter((x) => x.startDate <= sunday && (!x.endDate || x.endDate >= monday)).at(-1) ?? null;
        const lastMin = wc?.weeklyHours ? Math.round(Number(wc.weeklyHours) * 60) : null;
        const daily = weekDates(monday).map((d) => {
          const k = own.filter((x) => isActiveOn(x, d)).at(-1);
          return k && k.kind !== "extra" && k.weeklyHours ? Math.round(Number(k.weeklyHours) * 60) : null;
        });
        const mixed = mixedWeekMinutes(daily);
        const contractMin = mixed ?? lastMin;
        const comp = row.split.complementary;
        let week = 0;
        const parts: { date: string; establishmentId: string; minutes: number }[] = [];
        for (let i = 0; i < 7; i++) {
          const day = addDays(monday, i);
          const mine = shiftsBy.get(cell(establishmentId, p.id, day)) ?? [];
          row.noShows += mine.filter((s) => s.validatedAt && s.noShow).length;
          const ev = eventsBy.get(cell(establishmentId, p.id, day)) ?? [];
          // Même choix que la masse salariale estimée (FIN-PAYROLL-001), planning pris même non publié ici (préparation, signalé).
          const h = chooseDayMinutes(mine, ev, { plannedFallback: "any" });
          row.plannedMin += h.plannedMin;
          row.meals += dayMeals(mine, ev, h);
          row.pendingClock += h.pendingClock;
          const worked = h.minutes;
          if (absentButClocked(mine, ev)) row.absentClocked.push(day);
          // RH-16 : période ouverte (arrivée ou pause sans départ) sur une journée non validée.
          const okEv = ev.filter((x) => x.status === "ok");
          const lastKind = okEv[okEv.length - 1]?.kind;
          if (
            h.method !== "validated" &&
            lastKind &&
            lastKind !== "out" &&
            day >= `${month}-01` &&
            day <= monthLast &&
            day < today
          )
            row.incompleteDays.push(day);
          if (worked > 0 && h.method === "validated") row.days.validated++;
          else if (worked > 0 && h.method === "clock") row.days.clock++;
          else if (worked > 0 && h.method === "planning") {
            row.days.planned++;
            if (halfAbsentShifts.size && mine.some((s) => halfAbsentShifts.has(s.id))) row.halfAbsentDays.push(day);
            if (day < today) {
              row.days.plannedPast++;
              if (!row.days.firstPlannedPast || day < row.days.firstPlannedPast) row.days.firstPlannedPast = day;
            } else row.upcomingMin += worked;
          }
          if (worked > 0) {
            row.nightMin += dayNightMinutes(mine, ev, h);
            const holiday = publicHolidayOn(day, department);
            const late = dayMinutesAfterMidnight(day, mine, ev, h);
            if (holiday)
              row.holidays.push({
                date: day,
                label: holiday,
                minutes: worked,
                ...(late > 0 ? { afterMidnight: late } : {}),
              });
            const next = addDays(day, 1);
            const nextHoliday = late > 0 ? publicHolidayOn(next, department) : null;
            if (nextHoliday) row.holidays.push({ date: next, label: nextHoliday, minutes: late, eve: day });
          }
          week += worked;
          if (worked > 0) parts.push({ date: day, establishmentId, minutes: worked });
          // Heures des autres établissements : validées ou pointées seulement (un planning non validé ailleurs, par exemple un
          // shift resté après une mutation, ne déplace pas le seuil des heures supplémentaires ; il est signalé).
          for (const est of siblings) {
            const o = chooseDayMinutes(
              shiftsBy.get(cell(est, p.id, day)) ?? [],
              eventsBy.get(cell(est, p.id, day)) ?? [],
              { plannedFallback: "any" },
            );
            if (o.minutes <= 0) continue;
            if (o.method === "validated" || o.method === "clock") {
              parts.push({ date: day, establishmentId: est, minutes: o.minutes });
              row.elsewhereMin += o.minutes;
            } else row.elsewherePendingMin += o.minutes;
          }
          const d = doneDay(
            day,
            workRegime(own.filter((x) => isActiveOn(x, day)).at(-1)),
            ownSites.map((est) => ({
              shifts: shiftsBy.get(cell(est, p.id, day)) ?? [],
              events: eventsBy.get(cell(est, p.id, day)) ?? [],
            })),
          );
          if (d) done.push(d);
        }
        row.workedMin += week;
        // Bande d'heures (v0.241) : payé sur la base du contrat ; seules les heures sup « structurelles » du contrat (39 h → 36e à
        // 39e heure) restent majorées, l'écart de la semaine va au compteur de la bande d'heures.
        if (workRegime(wc) !== "heures") {
          // Forfait en jours ou dirigeant : ni heures supplémentaires ni complémentaires (L3121-62). L'export en donnait à payer
          // au cadre passé au forfait, dont la durée hebdomadaire d'origine reste enregistrée (C02-213).
        } else if (hourBank && wc && wc.kind !== "extra" && contractMin !== null) {
          // Audit ChatGPT PEO-21 (v0.565) : les heures structurelles d'une semaine ne vont que dans UN export, celui de
          // l'établissement où le salarié a le plus travaillé cette semaine (à égalité : son établissement en fin de mois).
          const elsewhere = parts
            .filter((x) => x.establishmentId !== establishmentId)
            .reduce((t, x) => t + x.minutes, 0);
          const here = week > elsewhere || (week === elsewhere && staff.homeAt(p, monthLast) === establishmentId);
          if (here) {
            const s = contractualWeekSplit(daily);
            row.split = addSplits(row.split, s);
            row.contractOt = addSplits(row.contractOt, { ...s, complementary: 0, comp10: 0, comp25: 0 });
          }
        } else {
          const cm = wc?.kind === "extra" ? null : contractMin;
          const leaveMin = parts.length
            ? paidLeaveThresholdMinutes(
                cm,
                weekLeave.filter((a) => a.employeeId === p.id && a.date >= monday && a.date <= sunday),
                parts.map((x) => x.date),
              )
            : 0;
          row.leaveThresholdMin += leaveMin;
          const ws = splitWeekAcross(parts, cm, splitWeek, leaveMin).get(establishmentId) ?? EMPTY_SPLIT;
          // RHP-01 : part prévue au contrat = tout − ce qui dépasse la durée du contrat.
          const beyond = splitWeekAcross(parts, cm, splitBeyondContract, leaveMin).get(establishmentId) ?? EMPTY_SPLIT;
          row.contractOt = addSplits(row.contractOt, subSplits(ws, beyond));
          // RH-02 : heures sup converties en repos → jamais aussi dans les colonnes payées (pas de double compensation).
          if (overtimeAsRest && wc && wc.kind !== "extra") {
            const r = splitWithRest(ws, contractMin);
            row.split = addSplits(row.split, r.paid);
            row.restMin += r.restMin;
            row.restCreditMin += r.restCreditMin;
          } else row.split = addSplits(row.split, ws);
        }
        if (mixed !== null && row.split.complementary > comp) row.mixedWeeks.push(monday);
      }
      if (
        siblings.some((x) => !canAccessEstablishment(ctx, x)) &&
        (row.elsewhereMin > 0 || row.elsewherePendingMin > 0)
      ) {
        row.elsewhereMin = 0;
        row.elsewherePendingMin = 0;
        row.elsewhereHidden = true;
      }
      row.legalOvers = legalOvers(
        p.team,
        p.birthDate,
        done,
        doneDay(
          eveDay,
          workRegime(own.filter((x) => isActiveOn(x, eveDay)).at(-1)),
          ownSites.map((est) => ({
            shifts: eveShifts.filter((s) => s.establishmentId === est && s.employeeId === p.id),
            events: eveEvents.filter((x) => x.establishmentId === est && x.employeeId === p.id),
          })),
        ),
      );
      for (const a of absences.filter((x) => x.employeeId === p.id)) {
        row.absences[a.kind] = (row.absences[a.kind] ?? 0) + (a.part === "journee" ? 1 : 0.5);
        (row.absenceDates[a.kind] ??= []).push(a.date);
      }
      return row;
    })
    .filter(
      (r) =>
        r.workedMin > 0 ||
        r.plannedMin > 0 ||
        Object.keys(r.absences).length > 0 ||
        r.pendingClock > 0 ||
        r.incompleteDays.length > 0 ||
        r.absentClocked.length > 0,
    )
    .sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));

  return {
    month,
    from,
    to,
    weeks: mondays.length,
    hourBank,
    overtimeAsRest,
    rows,
    absenceKinds: ABSENCE_KINDS.filter((k) => rows.some((r) => r.absences[k.code])),
  };
}
