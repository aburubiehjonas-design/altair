/**
 * Bande d'heures (lissage annuel du temps de travail, v0.241) : réglage par établissement. Activée, chaque salarié est
 * payé sur la base de son contrat ; chaque semaine, l'écart entre les heures réalisées et la base du contrat s'ajoute à
 * un compteur individuel, remis à 0 au 1er janvier. Le gérant ramène le compteur vers 0 en posant des repos
 * « Récupération bande d'heures » (RB), qui ne dispensent pas des heures du contrat.
 *
 * Heures réalisées : journée validée (heures réelles), sinon pointée, sinon planifiée. Congés, arrêts, fériés… (absences qui dispensent du
 * contrat) comptent comme faits : 1/5 de la base hebdomadaire par journée, 1/10 par demi-journée. Le repos
 * hebdomadaire, l'indisponibilité, l'absence injustifiée et la récupération bande d'heures ne comptent pas.
 * Indicateur de gestion établi à partir du planning : le dispositif doit être prévu par un accord collectif.
 */
import { anneeInvraisemblable } from "@/lib/team/date-plausible";
import { isCalendarDay, jourParis } from "@/lib/format/date-heure";
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { morceaux } from "@/lib/cache/morceaux";
import { dueWeeklyHours, isActiveOn } from "@/lib/team/hr";
import { workRegime } from "@/lib/team/heures-legales";
import { visibleAbsenceKind } from "@/lib/team/absence-privacy";
import { contractWeek, paidAbsenceTenths } from "@/lib/team/hour-bank-absences";
import { dayMinutesAcross } from "@/lib/team/day-hours";
import { convertir, rangerLong, souffleur } from "@/lib/web/souffleur";
import { CONTRACT_EXEMPT_ABSENCE_KINDS, addDays, isoWeekNumber, mondayOf, weekDates } from "@/lib/team/planning";
import { gridStyle } from "@/lib/team/planning-month-grille";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment, requireOwnEstablishment } from "@/lib/services/core/scope";
import { tellCounterCorrected } from "@/lib/services/team/alertes-salarie";
import { DomainError } from "@/lib/errors";

/** Valeur d'une journée pour convertir le compteur en jours (porteur, 2026-12-08) : 1 jour = 8 h. */
export const HOUR_BANK_DAY_MINUTES = 480;
/** Solde exprimé en jours de 8 h et heures restantes, à la minute : 9h30 → { days: 1, minutes: 90 }. */
export const asBankDays = (minutes: number) => {
  const m = Math.abs(minutes);
  return { days: Math.floor(m / HOUR_BANK_DAY_MINUTES), minutes: m % HOUR_BANK_DAY_MINUTES };
};

export interface HourBankDay {
  date: string;
  /** Minutes réalisées ce jour-là (shifts + absence qui dispense du contrat). */
  done: number;
  /** Code court de l'absence du jour (« CP », « RB »…), s'il y en a une ; « absent » sans droit sur les motifs (C13-121). */
  absence: string | null;
}
export interface HourBankWeek {
  monday: string;
  label: string;
  /** Base du contrat sur la semaine (minutes), au prorata des jours sous contrat dans l'année. */
  base: number;
  /** Heures réalisées (minutes), absences qui dispensent du contrat comprises. */
  done: number;
  diff: number;
  /** Solde cumulé depuis le 1er janvier (minutes). */
  balance: number;
  /** Jours de récupération bande d'heures posés dans la semaine (demi-journée = 0,5). */
  rbDays: number;
  /** Détail jour par jour, du lundi au dimanche (v0.264). */
  days: HourBankDay[];
}
export interface HourBankEmployee {
  id: string;
  name: string;
  team: string;
  /** Heures hebdomadaires du contrat en vigueur (minutes), null si inconnues. */
  contractMinutes: number | null;
  weeks: HourBankWeek[];
  /** Solde à la fin de la semaine de référence (minutes). */
  balance: number;
  /**
   * Jours de RB (journée de 8 h) qu'il reste à poser pour revenir à 0, arrondi à la demi-journée supérieure : sans le
   * solde déjà reporté sur l'année suivante ni les RB déjà placés après la semaine de référence (C12-239).
   */
  daysToPost: number;
  /** Jours de RB déjà placés après la semaine de référence (demi-journée = 0,5). */
  rbPlanned: number;
  /** v0.295 : solde reporté de l'année précédente (minutes), compté dès le 1er janvier. */
  opening: number;
  /** v0.295 : corrections de l'année (minutes signées, toutes dates). */
  corrections: number;
  /** v0.295 : solde emporté sur l'année suivante (report), null s'il n'y en a pas. */
  reportedOut: number | null;
  /** v0.295 : solde à la dernière semaine planifiée de l'année (avec le planning à venir), avant report. */
  projected: number;
  /** v0.295 : corrections et report de l'année, pour les afficher et les annuler. */
  adjustments: { id: string; kind: "correction" | "report"; effectiveDate: string; minutes: number; reason: string }[];
}

const absenceShortCode = (kind: string) => gridStyle(kind).code;

export async function hourBankEnabled(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const [e] = await dbx
    .select({ on: schema.establishments.hourBank })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, establishmentId)),
    );
  return e?.on ?? false;
}

/** Active ou désactive la bande d'heures pour un établissement (droit de gérer l'équipe). */
export async function setHourBank(
  ctx: AccessContext,
  establishmentId: string,
  on: boolean,
  dbx: DB = defaultDb,
  opts: { today?: string } = {},
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const before = await hourBankEnabled(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.establishments)
      .set({ hourBank: on })
      .where(
        and(
          eq(schema.establishments.organizationId, ctx.organizationId),
          eq(schema.establishments.id, establishmentId),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: on ? "hour_bank.enable" : "hour_bank.disable",
      entityType: "establishment",
      entityId: establishmentId,
      before: { hourBank: before },
      after: { hourBank: on, date: opts.today ?? jourParis(new Date()) },
    });
  });
}

/**
 * Année d'un jour pour la bande d'heures : celle du lundi de sa semaine, comme la paie du mois (v0.862). Couper la semaine
 * du Nouvel An en deux créait de fausses heures en plus d'un côté et en moins de l'autre selon les jours de repos.
 */
export const hourBankYear = (day: string) => Number(mondayOf(day).slice(0, 4));
/** Premier lundi de l'année : début de la bande d'heures. */
export const hourBankYearStart = (year: number) => addDays(mondayOf(addDays(`${year}-01-01`, -1)), 7);

/**
 * Compteurs de l'année de `asOf` pour les salariés de l'établissement : semaines du lundi de la première semaine
 * planifiée (shift ou absence) jusqu'à la semaine de `asOf` incluse, ou jusqu'à la dernière semaine planifiée si
 * `includePlanned` (pour voir le solde prévu). Solde de référence : fin de la semaine de `asOf`.
 */
export async function hourBankBalances(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string,
  opts: { includePlanned?: boolean; employeeId?: string } = {},
  dbx: DB = defaultDb,
): Promise<HourBankEmployee[]> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return computeHourBank(ctx, establishmentId, asOf, opts, dbx);
}

/**
 * Compteur du salarié connecté (v0.395, appli « Mon planning ») : sa fiche seulement, sans le droit de voir l'équipe.
 * Null si la bande d'heures n'est pas activée pour son établissement.
 */
export async function myHourBank(
  ctx: AccessContext,
  me: { id: string; establishmentId: string },
  asOf: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "self.view");
  await requireOwnEstablishment(ctx, me, dbx);
  if (!(await hourBankEnabled(ctx, me.establishmentId, dbx))) return null;
  const [row] = await computeHourBank(ctx, me.establishmentId, asOf, { employeeId: me.id }, dbx);
  return row ?? null;
}

/** Range des lignes par clé, dans l'ordre reçu. */
function by<T>(rows: readonly T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const l = m.get(k);
    if (l) l.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/** Journée d'un salarié, prévue ou pointée, et ses minutes retenues. */
interface WorkedDay {
  employeeId: string;
  date: string;
  minutes: number;
}
/** Une ligne par salarié et par jour. */
const KEPT_DAYS = new LectureGardee<readonly WorkedDay[]>((v) => v.length);

/**
 * Minutes de chaque journée de l'année. L'équipe entière n'est recalculée que si un shift, un pointage ou une absence de ces
 * salariés a changé (audit vitesse 360°, lot 6 : 34 000 lignes relues à chaque ouverture de la page).
 */
export async function workedDays(ctx: AccessContext, employeeIds: string[], from: string, to: string, dbx: DB) {
  if (dbx !== defaultDb || employeeIds.length < 2) return workedDaysUncached(ctx, employeeIds, from, to, dbx);
  // Une ligne par journée : le passé et le mois en cours se gardent à part (vitesse, tour 93).
  return (await Promise.all(morceaux({ from, to }).map((p) => workedDaysKept(ctx, employeeIds, p.from, p.to)))).flat();
}

async function workedDaysKept(ctx: AccessContext, employeeIds: string[], from: string, to: string) {
  const e = schema.employees,
    k = schema.employeeContracts,
    org = ctx.organizationId,
    jours = { from, to };
  return KEPT_DAYS.lire(
    `${org}|${[...employeeIds].sort().join(",")}|${from}|${to}`,
    () =>
      empreinteDe(defaultDb, [
        { suivie: "shifts", org, scopes: employeeIds, jours },
        { suivie: "clock_events", org, scopes: employeeIds, jours },
        // Une absence écarte le service du jour (`expectedShift`).
        { suivie: "planning_absences", org, scopes: employeeIds, jours },
        // Un départ aussi : sortie des effectifs et fin du dernier contrat (C02-179).
        { table: e, where: and(eq(e.organizationId, org), inArray(e.id, employeeIds)) },
        { table: k, where: and(eq(k.organizationId, org), inArray(k.employeeId, employeeIds)) },
      ]),
    () => workedDaysUncached(ctx, employeeIds, from, to, defaultDb),
  );
}

async function workedDaysUncached(
  ctx: AccessContext,
  employeeIds: string[],
  from: string,
  to: string,
  dbx: DB,
): Promise<WorkedDay[]> {
  const [shifts, clockEvents] = await allFor(dbx, [
    () =>
      dbx
        .select({
          establishmentId: schema.shifts.establishmentId,
          employeeId: schema.shifts.employeeId,
          date: schema.shifts.date,
          startTime: schema.shifts.startTime,
          endTime: schema.shifts.endTime,
          breakMinutes: schema.shifts.breakMinutes,
          actualStart: schema.shifts.actualStart,
          actualEnd: schema.shifts.actualEnd,
          actualBreakMinutes: schema.shifts.actualBreakMinutes,
          noShow: schema.shifts.noShow,
          validatedAt: schema.shifts.validatedAt,
        })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, employeeIds),
            expectedShift(),
            gte(schema.shifts.date, from),
            lte(schema.shifts.date, to),
          ),
        ),
    // RH-15 (v0.542) : la pointeuse compte aussi, comme pour la paie (journée validée, sinon pointée, sinon prévue).
    () =>
      dbx
        .select({
          employeeId: schema.clockEvents.employeeId,
          establishmentId: schema.clockEvents.establishmentId,
          day: schema.clockEvents.day,
          kind: schema.clockEvents.kind,
          at: schema.clockEvents.at,
          status: schema.clockEvents.status,
        })
        .from(schema.clockEvents)
        .where(
          and(
            eq(schema.clockEvents.organizationId, ctx.organizationId),
            inArray(schema.clockEvents.employeeId, employeeIds),
            gte(schema.clockEvents.day, from),
            lte(schema.clockEvents.day, to),
            ne(schema.clockEvents.status, "annule"),
          ),
        )
        .orderBy(asc(schema.clockEvents.at)),
  ]);
  // PERF-10 (audit performance 19/12/2026) : shifts et pointages rangés par salarié et par jour une seule fois.
  // Pour 100 salariés, l'année fait plus de 60 000 lignes : les autres pages passent pendant le calcul (C10-175).
  const shiftsOn = await rangerLong(shifts, (s) => `${s.employeeId}|${s.date}`),
    eventsOn = await rangerLong(clockEvents, (x) => `${x.employeeId}|${x.day}`);
  return convertir(new Set([...shiftsOn.keys(), ...eventsOn.keys()]), (k) => {
    const [employeeId, date] = k.split("|") as [string, string];
    // Même règle que la paie et la masse salariale (`dayMinutesAcross`, RH-15).
    const minutes = dayMinutesAcross(shiftsOn.get(k) ?? [], eventsOn.get(k) ?? [], { plannedFallback: "any" });
    return { employeeId, date, minutes };
  });
}

/** Jours de récupération bande d'heures parmi ces absences (demi-journée = 0,5). */
const rbDaysOf = (rows: readonly { kind: string; part: string }[]) =>
  rows.filter((a) => a.kind === "recup_bande").reduce((n, a) => n + (a.part === "journee" ? 1 : 0.5), 0);

/** Durée due à la semaine : un dirigeant ou un stagiaire n'a pas d'heures à rattraper ni à récupérer (C02-262). */
const bankHours = (c: Parameters<typeof dueWeeklyHours>[0] & Parameters<typeof workRegime>[0]) =>
  c && workRegime(c) === "heures" ? dueWeeklyHours(c) : null;

/** Calcul commun (droits vérifiés par l'appelant). */
async function computeHourBank(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string,
  opts: { includePlanned?: boolean; employeeId?: string },
  dbx: DB,
): Promise<HourBankEmployee[]> {
  const year = String(hourBankYear(asOf)),
    yearStart = hourBankYearStart(Number(year)),
    yearEnd = addDays(hourBankYearStart(Number(year) + 1), -1);
  const emps = (
    await dbx
      .select()
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.establishmentId, establishmentId),
        ),
      )
  ).filter((e) => !opts.employeeId || e.id === opts.employeeId);
  const ids = emps.map((e) => e.id);
  if (!ids.length) return [];
  const [contracts, worked, absences, adjustments] = await allFor(dbx, [
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () => workedDays(ctx, ids, yearStart, yearEnd, dbx),
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, yearStart),
            lte(schema.planningAbsences.date, yearEnd),
            absenceWhileEmployed(),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.hourBankAdjustments)
        .where(
          and(
            eq(schema.hourBankAdjustments.organizationId, ctx.organizationId),
            inArray(schema.hourBankAdjustments.employeeId, ids),
            inArray(schema.hourBankAdjustments.year, [Number(year) - 1, Number(year)]),
          ),
        ),
  ]);
  const refMonday = mondayOf(asOf);
  const out: HourBankEmployee[] = [];
  const souffler = souffleur();
  const workedBy = by(worked, (w) => w.employeeId),
    absencesBy = by(absences, (a) => a.employeeId),
    contractsBy = by(contracts, (c) => c.employeeId),
    adjustmentsBy = by(adjustments, (a) => a.employeeId);
  for (const e of emps) {
    await souffler();
    // Le plus récent d'abord : un avenant dont l'ancien contrat n'a pas été clos vaut dès son premier jour, comme dans
    // Mes heures et la paie (tour 215). La bande gardait l'ancienne durée.
    const own = (contractsBy.get(e.id) ?? []).toSorted((a, b) => (a.startDate < b.startDate ? 1 : -1));
    const mine = workedBy.get(e.id) ?? [],
      abs = absencesBy.get(e.id) ?? [];
    const minutesOn = new Map(mine.map((w) => [w.date, w.minutes]));
    const dayMinutes = (d: string) => minutesOn.get(d) ?? 0;
    // Un jour seulement pointé compte aussi (C02-028) : sans planning, le compteur restait vide malgré les pointages.
    const dates = [...mine.map((w) => w.date), ...abs.map((a) => a.date)].sort();
    const current = own
      .filter((c) => isActiveOn(c, asOf) || c.startDate <= asOf)
      .sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0];
    const contractMinutes = bankHours(current) ? Math.round(Number(bankHours(current)) * 60) : null;
    // Corrections et reports (v0.295) : le report de l'année précédente ouvre le compteur au 1er janvier.
    const adj = adjustmentsBy.get(e.id) ?? [];
    const opening = adj
      .filter((a) => a.kind === "report" && a.year === Number(year) - 1)
      .reduce((n, a) => n + a.minutes, 0);
    const corr = adj
      .filter((a) => a.kind === "correction" && a.year === Number(year))
      .sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1));
    const report = adj.find((a) => a.kind === "report" && a.year === Number(year)) ?? null;
    const extra = {
      opening,
      corrections: corr.reduce((n, a) => n + a.minutes, 0),
      reportedOut: report?.minutes ?? null,
      adjustments: [...corr, ...(report ? [report] : [])].map((a) => ({
        id: a.id,
        kind: a.kind as "correction" | "report",
        effectiveDate: a.effectiveDate,
        minutes: a.minutes,
        reason: a.reason,
      })),
    };
    const corrUpTo = (d: string) => corr.filter((a) => a.effectiveDate <= d).reduce((n, a) => n + a.minutes, 0);
    const hasAdj = opening !== 0 || corr.length > 0 || !!report;
    // Forfait en jours, dirigeant, stagiaire, extra sans durée : pas de ligne vide à 0 h, sauf solde ancien à régler (C02-214, C02-262).
    const noHours =
      !!current &&
      !hasAdj &&
      (workRegime(current) !== "heures" || (current.kind === "extra" && contractMinutes === null));
    if (!dates.length) {
      if (noHours) continue;
      if (!e.archivedAt && ((current && (current.endDate === null || current.endDate >= yearStart)) || hasAdj)) {
        const bal = opening + corrUpTo(addDays(refMonday, 6));
        out.push({
          id: e.id,
          name: `${e.firstName} ${e.lastName}`,
          team: e.team,
          contractMinutes,
          weeks: [],
          balance: bal,
          daysToPost: daysLeftToPost(bal, extra.reportedOut, 0),
          rbPlanned: 0,
          ...extra,
          projected: opening + extra.corrections,
        });
      }
      continue;
    }
    const lastMonday = opts.includePlanned ? [refMonday, mondayOf(dates.at(-1)!)].sort().at(-1)! : refMonday;
    const weeks: HourBankWeek[] = [];
    const firstMonday = mondayOf(dates[0]!);
    let balance = opening + corr.filter((a) => a.effectiveDate < firstMonday).reduce((n, a) => n + a.minutes, 0),
      refBalance = balance;
    let lastSunday = addDays(firstMonday, -1);
    for (let m = firstMonday; m <= lastMonday; m = addDays(m, 7)) {
      const days = weekDates(m).filter((d) => d >= yearStart && d <= yearEnd);
      // Chaque jour suit le contrat en vigueur ce jour-là : un avenant peut commencer en milieu de semaine (C02-027).
      const week = contractWeek(
        days.map((date) => {
          const c = own.find((x) => isActiveOn(x, date)),
            hours = bankHours(c);
          return { date, weeklyMinutes: c && (hours ? Math.round(Number(hours) * 60) : null) };
        }),
      );
      if (week.base === null) continue;
      const base = week.base;
      const counts = new Set(days.filter((d) => !week.unknown.has(d)));
      const inWeek = (d: string) => counts.has(d);
      const worked = [...counts].reduce((n, d) => n + dayMinutes(d), 0);
      // RH-03 : au plus 5 jours payés par semaine, jamais le dimanche (un congé posé sur 7 jours = la semaine du contrat).
      const tenths = paidAbsenceTenths(abs.filter((a) => inWeek(a.date) && CONTRACT_EXEMPT_ABSENCE_KINDS.has(a.kind)));
      const done = worked + Math.round([...tenths].reduce((n, [d, t]) => n + week.credit(d, t), 0));
      const rbDays = rbDaysOf(abs.filter((a) => inWeek(a.date)));
      const adjusted = corr
        .filter((a) => a.effectiveDate >= m && a.effectiveDate <= addDays(m, 6))
        .reduce((n, a) => n + a.minutes, 0);
      balance += done - base + adjusted;
      lastSunday = addDays(m, 6);
      if (m <= refMonday) refBalance = balance;
      const dayList: HourBankDay[] = weekDates(m).map((d) => {
        const w = dayMinutes(d);
        const a = abs.find((x) => x.date === d);
        const credit = Math.round(week.credit(d, tenths.get(d) ?? 0));
        return {
          date: d,
          done: inWeek(d) ? w + credit : 0,
          absence: a ? absenceShortCode(visibleAbsenceKind(ctx, a.kind)) : null,
        };
      });
      weeks.push({
        monday: m,
        label: `S${isoWeekNumber(m)}`,
        base,
        done,
        diff: done - base,
        balance,
        rbDays,
        days: dayList,
      });
    }
    // Une journée de récupération vaut 8 h (porteur, 2026-12-08), quelle que soit la durée du contrat.
    // Corrections datées après la dernière semaine comptée (ou dans une semaine sans contrat) : ajoutées au solde prévu.
    const counted = new Set(weeks.map((w) => w.monday));
    const leftover = corr
      .filter(
        (a) =>
          a.effectiveDate > lastSunday || (a.effectiveDate >= firstMonday && !counted.has(mondayOf(a.effectiveDate))),
      )
      .reduce((n, a) => n + a.minutes, 0);
    if (!weeks.some((w) => w.monday <= refMonday)) refBalance = opening + corrUpTo(addDays(refMonday, 6));
    else
      refBalance += corr
        .filter(
          (a) =>
            a.effectiveDate >= firstMonday &&
            a.effectiveDate <= addDays(refMonday, 6) &&
            !counted.has(mondayOf(a.effectiveDate)),
        )
        .reduce((n, a) => n + a.minutes, 0);
    if (noHours && !weeks.length) continue;
    const rbPlanned = rbDaysOf(abs.filter((a) => a.date > addDays(refMonday, 6)));
    out.push({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`,
      team: e.team,
      contractMinutes,
      weeks,
      balance: refBalance,
      daysToPost: daysLeftToPost(refBalance, extra.reportedOut, rbPlanned),
      rbPlanned,
      ...extra,
      projected: balance + leftover,
    });
  }
  return out.sort((a, b) => a.team.localeCompare(b.team, "fr") || a.name.localeCompare(b.name, "fr"));
}

/** Jours de RB qu'il reste à poser, reports et RB déjà placés déduits. */
export function daysLeftToPost(balance: number, reportedOut: number | null, rbPlanned: number) {
  const due = balance - Math.max(0, reportedOut ?? 0);
  return due > 0 ? Math.max(0, Math.ceil((due / HOUR_BANK_DAY_MINUTES) * 2) / 2 - rbPlanned) : 0;
}

/** Fin d'année : du 1er novembre à la fin de la semaine du Nouvel An, un solde non nul est à ramener à 0 ou à reporter. */
export const hourBankYearEndAlert = (asOf: string) =>
  asOf.slice(5) >= "11-01" || hourBankYear(asOf) < Number(asOf.slice(0, 4));

/**
 * Salariés à qui rappeler, en fin d'année, les jours à poser. Bande désactivée : les heures au-delà du contrat se paient,
 * personne n'a de jours à poser ; la page le demandait quand même (C02-177).
 */
export const staffToPost = <E extends { daysToPost: number }>(
  list: readonly E[],
  { on, past, today }: { on: boolean; past: boolean; today: string },
): E[] => (on && !past && hourBankYearEndAlert(today) ? list.filter((e) => e.daysToPost > 0) : []);

/* ── Corrections et reports (v0.295, sous-menu RH) ─────────────────────── */

export class HourBankError extends DomainError {}

async function employeeIn(ctx: AccessContext, establishmentId: string, employeeId: string, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const [e] = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.id, employeeId),
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
      ),
    );
  if (!e) throw new HourBankError("Salarié introuvable dans cet établissement.", { code: "introuvable" });
}
const cleanReason = (r: string) => {
  const v = r.trim();
  if (v.length < 3) throw new HourBankError("Motif obligatoire (3 caractères au moins).");
  return v.slice(0, 300);
};

/** Bande d'heures éteinte : le salarié ne la voit pas, il n'est pas dérangé pour elle. */
async function tellBank(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
) {
  if (await hourBankEnabled(ctx, establishmentId, tx)) await tellCounterCorrected(tx, ctx, employeeId, "heures");
}

/** Ajoute ou retire des heures au compteur à une date (motif obligatoire, journal). */
export async function addHourBankCorrection(
  ctx: AccessContext,
  input: { establishmentId: string; employeeId: string; minutes: number; date: string; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isCalendarDay(input.date)) throw new HourBankError("Date incomplète : choisissez le jour, le mois et l'année.");
  const annee = anneeInvraisemblable(input.date, { avant: 5, apres: 1 });
  if (annee) throw new HourBankError(annee);
  if (!Number.isInteger(input.minutes) || input.minutes === 0 || Math.abs(input.minutes) > 60000)
    throw new HourBankError("Nombre d'heures invalide (ex. +3, -1h30).");
  await employeeIn(ctx, input.establishmentId, input.employeeId, dbx);
  const reason = cleanReason(input.reason);
  await dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId: input.establishmentId,
      employeeId: input.employeeId,
      kind: "correction",
      year: hourBankYear(input.date),
      effectiveDate: input.date,
      minutes: input.minutes,
      reason,
      createdBy: ctx.userId,
    };
    const suite = { employeeId: input.employeeId, establishmentId: input.establishmentId };
    if (await dejaSaisi(tx, schema.hourBankAdjustments, `bande_heures:${input.employeeId}`, saisie, suite)) return;
    const [row] = await tx.insert(schema.hourBankAdjustments).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "hour_bank.correct",
      entityType: "employee",
      entityId: input.employeeId,
      establishmentId: input.establishmentId,
      after: row,
    });
    await tellBank(tx, ctx, input.establishmentId, input.employeeId);
  });
}

/**
 * Reporte un solde de l'année `year` sur l'année suivante : retiré au 31/12, il ouvre le compteur au 1er janvier.
 * Un seul report par salarié et par année : un nouveau remplace l'ancien.
 */
export async function reportHourBank(
  ctx: AccessContext,
  input: { establishmentId: string; employeeId: string; year: number; minutes: number; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2100)
    throw new HourBankError("Année invalide.");
  if (!Number.isInteger(input.minutes) || input.minutes === 0 || Math.abs(input.minutes) > 60000)
    throw new HourBankError("Nombre d'heures à reporter invalide.");
  await employeeIn(ctx, input.establishmentId, input.employeeId, dbx);
  const reason = cleanReason(input.reason);
  const H = schema.hourBankAdjustments;
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `bande_heures:${input.employeeId}`);
    const [before] = await tx
      .select()
      .from(H)
      .where(
        and(
          eq(H.organizationId, ctx.organizationId),
          eq(H.employeeId, input.employeeId),
          eq(H.year, input.year),
          eq(H.kind, "report"),
        ),
      );
    if (before) await tx.delete(H).where(eq(H.id, before.id));
    const [row] = await tx
      .insert(H)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        employeeId: input.employeeId,
        kind: "report",
        year: input.year,
        effectiveDate: `${input.year}-12-31`,
        minutes: input.minutes,
        reason,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "hour_bank.report",
      entityType: "employee",
      entityId: input.employeeId,
      establishmentId: input.establishmentId,
      before: before ?? null,
      after: row,
    });
    await tellBank(tx, ctx, input.establishmentId, input.employeeId);
  });
}

/** Annule une correction ou un report (journal). */
export async function deleteHourBankAdjustment(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const H = schema.hourBankAdjustments;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HourBankError("Ligne introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(H)
    .where(and(eq(H.id, id), eq(H.organizationId, ctx.organizationId)));
  if (!r) throw new HourBankError("Ligne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(H).where(eq(H.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `hour_bank.${r.kind}.delete`,
      entityType: "employee",
      entityId: r.employeeId,
      establishmentId: r.establishmentId,
      before: r,
    });
    await tellBank(tx, ctx, r.establishmentId, r.employeeId);
  });
}
