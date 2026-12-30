/**
 * Préparation de la paie du mois, par établissement : pour chaque salarié, heures travaillées (shift validé,
 * sinon pointage, sinon planning à défaut, signalé), heures complémentaires et supplémentaires par tranche HCR,
 * repas pris sur place, absences par motif, pointages à valider. Export CSV pour le cabinet de paie.
 * Ce n'est pas un bulletin : les montants ne sont pas calculés ici.
 */
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { groupBy } from "@/lib/cache/memo";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPayrollRead, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { payrollSpan } from "@/lib/team/payroll-span";
import { payrollLegalOvers } from "@/lib/services/team/payroll-legal";
import { type LegalOver } from "@/lib/team/heures-legales";
import { ABSENCE_KINDS } from "@/lib/team/planning";
import { absentButClocked, chooseDayMinutes } from "@/lib/team/day-hours";
import { departmentOf } from "@/lib/forecast/calendar";
import { serviceDay } from "@/lib/team/clock";
import { mondaysOfMonth, type WeekSplit } from "@/lib/team/payroll";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { lireMoisDePaie } from "@/lib/services/team/payroll-lectures";
import { ligneDePaie } from "@/lib/services/team/payroll-salarie";
import { souffleur } from "@/lib/web/souffleur";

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
  /** `inDays` : forfait en jours ; la durée hebdomadaire d'origine reste enregistrée, mais elle ne se montre pas (CA02-92). */
  contract: { kind: string; weeklyHours: string | null; inDays: boolean } | null;
  workedMin: number;
  plannedMin: number;
  /**
   * Jours comptés : shift validé, pointage, planning (à défaut, non confirmé). `plannedPast` : jours d'après le planning
   * déjà passés (seuls ceux-là sont « non confirmés » ; un jour à venir n'a pas encore pu être pointé, audit RH 21/12 RH-05).
   */
  days: { validated: number; clock: number; planned: number; plannedPast: number; firstPlannedPast?: string };
  /** Minutes prévues au planning pour les jours à venir (aujourd'hui compris), déjà dans `workedMin` (RH-05). */
  upcomingMin: number;
  /** Forfait en jours : demi-journées travaillées, et celles encore à venir au planning (C02-263). Absent : contrat aux heures. */
  dayRate?: { halves: number; upcoming: number };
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
  /** Premier jour marqué absent, premier jour qui a un pointage à valider : le contrôle du mois ouvre ce jour (C12-210). */
  firstNoShow?: string;
  firstPending?: string;
  absences: Record<string, number>;
  /** Jours de chaque absence, par motif (RH-04) : le cabinet en a besoin pour les indemnités et la carence. */
  absenceDates: Record<string, { date: string; part: string }[]>;
  pendingClock: number;
  /** Jours où il manque une arrivée ou un départ, non validés (RH-16) : heures non comptées, à corriger. */
  incompleteDays: string[];
  /** Jours validés « non venu » avec une arrivée pointée : 0 heure comptée, à trancher (C02-152). */
  absentClocked: string[];
  /** Jours comptés d'après le planning alors que le salarié est absent une partie du service : heures à vérifier (CA02-10). */
  halfAbsentDays: string[];
  /** Lundis des semaines à deux durées de contrat (avenant en milieu de semaine) avec des heures complémentaires (C02-182). */
  mixedWeeks: string[];
  /** Lundis des semaines finies, sous contrat, sans une heure ici ni ailleurs : planning ou pointages oubliés (tour 255). */
  emptyWeeks: string[];
  /**
   * Lundis des semaines où les heures au-delà du contrat d'ici changeraient avec les heures passées d'un autre restaurant de la société, prévues
   * mais ni pointées ni validées : tant qu'elles attendent, les heures majorées de l'export sont provisoires (tour 247).
   */
  pendingAcrossWeeks: string[];
  /** Durées maximales ou repos non respectés dans les heures faites, validées ou pointées (C02-210). */
  legalOvers: LegalOver[];
  /** Ces limites comptent aussi des heures faites dans un autre restaurant du groupe : à dire à côté du chiffre. */
  legalAcross: boolean;
  /** Jours où deux services faits se chevauchent : ces minutes sont comptées deux fois. */
  doubledDays: { date: string; minutes: number; across?: boolean }[];
  /** Jours avec un service assez long sans la pause légale, dans les heures faites (C02-221). */
  withoutBreak: string[];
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
): Promise<readonly ToConfirm[]> {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new PayrollError("Mois invalide.");
  const today = serviceDay(new Date());
  const read = () => toConfirmUncached(ctx, establishmentId, month, today, dbx);
  if (dbx !== defaultDb) return read();
  const org = ctx.organizationId,
    jours = payrollSpan(month);
  return KEPT_TO_CONFIRM.lire(
    `${org}|${establishmentId}|${month}|${today}`,
    () =>
      empreinteDe(dbx, [
        { suivie: "shifts", org, jours },
        { suivie: "clock_events", org, jours },
        { suivie: "planning_absences", org, jours },
        // Un départ écarte les services restés au planning (`expectedShift`).
        ...[schema.employees, schema.employeeContracts].map((table) => ({
          table,
          where: eq(table.organizationId, org),
        })),
      ]),
    read,
  );
}
/** Gardées tant qu'aucune heure n'a changé (C10-130) : l'accueil relisait un mois de pointages par restaurant à chaque ouverture. */
const KEPT_TO_CONFIRM = new LectureGardee<readonly ToConfirm[]>((v) => v.length);

async function toConfirmUncached(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  dbx: DB,
): Promise<ToConfirm[]> {
  const { from, to } = payrollSpan(month);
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
  const monthLast = lastDayOf(month);
  // Journée de service en cours : un salarié encore en service n'est pas un oubli.
  const today = serviceDay(new Date());
  const lu = await lireMoisDePaie(ctx, establishmentId, month, monthLast, dbx);
  const { from, to, people, siblings, bankOn, overtimeAsRest, cpUnit, legalSites } = lu;
  const mois = { ...lu, establishmentId, month, monthLast, mondays, today, department };
  const ailleursCache = siblings.some((x) => !canAccessEstablishment(ctx, x));
  // Un mois pour 100 salariés : les autres pages passent entre deux personnes (C10-176).
  const souffler = souffleur(),
    lignes: ReturnType<typeof ligneDePaie>[] = [];
  for (const p of people) {
    await souffler();
    lignes.push(ligneDePaie(p, mois, fullName(p), ailleursCache));
  }
  const legal = lignes.map((x) => x.legal);
  const rows = lignes
    .map((x) => x.row)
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

  const overs = await payrollLegalOvers(ctx.organizationId, legalSites, from, legal, dbx);
  for (const r of rows) r.legalOvers = overs.get(r.employee.id) ?? [];

  return {
    month,
    from,
    to,
    weeks: mondays.length,
    hourBank: mondays.some(bankOn),
    overtimeAsRest,
    /** Jours ouvrables ou ouvrés : ce que décompte un congé payé. */
    cpUnit,
    rows,
    absenceKinds: ABSENCE_KINDS.filter((k) => rows.some((r) => r.absences[k.code])),
  };
}
