/**
 * « Mes heures » (v0.395, lot RH E, regard du salarié) : dans l'appli « Mon planning », le salarié voit en direct ses heures
 * du mois, son compteur de bande d'heures et ses congés. Uniquement sa fiche et les semaines publiées pour son équipe :
 * un brouillon du responsable n'apparaît jamais. Mêmes heures que la préparation de la paie : validées, sinon pointées,
 * sinon prévues.
 * Indicateurs de suivi établis à partir du planning : le bulletin de paie fait foi.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { dueWeeklyHours, isActiveOn } from "@/lib/team/hr";
import { chooseDayMinutes, dayMeals, dayMinutesAfterMidnight, dayNightMinutes } from "@/lib/team/day-hours";
import { absenceLabel, addDays, isoWeekNumber, mondayOf, realWorkedMinutes, weekDates } from "@/lib/team/planning";
import { weekDue } from "@/lib/services/team/planning-commun";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { departmentOf, publicHolidayOn } from "@/lib/forecast/calendar";
import { myEmployee, weeksTold } from "@/lib/services/team/my-employee";
import { todayParis } from "@/lib/services/team/employee-commun";
import { hourBankYear, hourBankYearStart, myHourBank } from "@/lib/services/team/hour-bank";
import { myLeaveBalance, myLeaveUnit } from "@/lib/services/team/leave";
import { cpCounted } from "@/lib/team/leave";
import { weekContract, workRegime } from "@/lib/team/heures-legales";
import { paidLeaveThresholdMinutes, splitBeyondContract, subSplits } from "@/lib/team/payroll";
import { restRules } from "@/lib/services/team/rest-settings";
import { requireOwnEstablishment } from "@/lib/services/core/scope";

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const lastDayOf = (ym: string) =>
  new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const shiftMonth = (ym: string, n: number) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

export interface MyWeekHours {
  monday: string;
  label: string;
  published: boolean;
  /** Minutes de la semaine entière (validé réel + prévu). */
  minutes: number;
  /** Heures attendues : contrat de la semaine moins les congés et arrêts, comme pour le responsable ; null si inconnues. */
  contract: number | null;
}
/** `day` : jour où le service commence, qui décide du mois de paie (nuit du 31 décembre : décembre). */
export type MyHoliday = { date: string; label: string; minutes: number; eve: boolean; day: string };
export interface MyMonthHours {
  month: string;
  label: string;
  /** Heures validées par le responsable (heures réelles). */
  validated: number;
  /** Heures prévues, ni validées ni pointées (passées ou à venir). */
  planned: number;
  total: number;
  /** Heures du contrat mensualisées (base × 52 / 12) au prorata des jours sous contrat, null sans contrat horaire ce mois-là. */
  contractMonth: number | null;
  /** Contrat commencé ou terminé en cours de mois. */
  contractPartial: boolean;
  /** Durées hebdomadaires du mois, dans l'ordre : deux quand un avenant change la durée en cours de mois (tour 156). */
  weeklyHours: string[];
  /** Jour où la dernière de ces durées commence, null si la durée ne change pas dans le mois (tour 215). */
  weeklyHoursSince: string | null;
  workedDays: number;
  /** `counted` : jours retirés du solde de congés, seulement s'ils diffèrent des jours posés (un dimanche ne compte pas). */
  absences: { kind: string; label: string; days: number; counted: string | null }[];
  weeks: MyWeekHours[];
  /** Dont heures de nuit (22 h à 7 h), comme dans la préparation de paie (tour 159). */
  night: number;
  /** Jours fériés travaillés, mêmes lignes qu'en paie ; `eve` : heures faites après minuit la veille du férié (tour 160). */
  holidays: MyHoliday[];
  /**
   * Semaines de la paie du mois (celles dont le lundi y tombe) : ce ne sont pas les jours du calendrier. Mêmes heures, nuits,
   * repas et fériés que la ligne envoyée au comptable (tour 174) ; `holidays` : seulement ceux qui tombent hors du mois.
   */
  pay: {
    from: string;
    to: string;
    minutes: number;
    night: number;
    meals: number;
    holidays: MyHoliday[];
    /** Restaurants où ces heures sont faites : chacun envoie sa part au cabinet (tour 203). */
    places: string[];
  };
  /**
   * Heures au-delà du contrat des semaines finies de la paie, dans tous les restaurants de la société (tour 166) : même calcul que
   * la préparation de paie. Null avec la bande d'heures (son compteur les suit), en forfait jours, ou sans semaine finie.
   */
  beyond: {
    complementary: number;
    overtime: number;
    asRest: boolean;
    /** Une partie des heures de ces semaines n'est que prévue : ni pointée, ni validée (tour 247). */
    unconfirmed: boolean;
  } | null;
  /** Semaines du mois pas encore publiées (leurs heures prévues ne sont pas comptées). */
  unpublished: number;
  /**
   * Heures pointées pas encore validées par le responsable, comptées à la place des heures prévues comme pour la paie
   * (v0.855) ; et heures déjà faites dans une semaine pas encore publiée (audit RH du 21/12, RH-06).
   */
  clocked: number;
}

/** Heures complémentaires et supplémentaires des semaines `mondays`, seuils et congés payés comptés comme en paie (tour 166). */
function beyondContract(
  mondays: string[],
  days: { date: string; minutes: number; planned: number }[],
  contractOn: (d: string) => typeof schema.employeeContracts.$inferSelect | null,
  absences: (typeof schema.planningAbsences.$inferSelect)[],
): MyMonthHours["beyond"] {
  let r: MyMonthHours["beyond"] = null;
  for (const monday of mondays) {
    const byDay = weekDates(monday).map(contractOn);
    const last = byDay.findLast(Boolean);
    const worked = days.filter((d) => mondayOf(d.date) === monday && d.minutes > 0);
    // Sans contrat enregistré, la paie compte quand même au-delà de 35 h (tour 247).
    if ((!last && !worked.length) || workRegime(last) !== "heures") continue;
    const { contractMinutes } = weekContract(byDay);
    const leave = paidLeaveThresholdMinutes(
      contractMinutes,
      absences.filter((a) => a.kind === "conge_paye" && mondayOf(a.date) === monday),
      worked.map((d) => d.date),
    );
    const split = subSplits(
      splitBeyondContract(leave + worked.reduce((n, d) => n + d.minutes, 0), contractMinutes),
      splitBeyondContract(leave, contractMinutes),
    );
    r ??= { complementary: 0, overtime: 0, asRest: false, unconfirmed: false };
    if (split.complementary + split.ot10 + split.ot20 + split.ot50 > 0)
      r.unconfirmed ||= worked.some((d) => d.planned > 0);
    r.complementary += split.complementary;
    r.overtime += split.ot10 + split.ot20 + split.ot50;
  }
  return r;
}

/**
 * Durées du contrat jour par jour, au prorata des jours calendaires comme le planning : embauché le 22, un salarié à 39 h lisait
 * « 169 h » pour décembre ; parti en octobre, il les lisait encore pour les mois suivants (tour 57).
 */
function contractHoursOf(from: string, to: string, contractOn: (d: string) => Parameters<typeof dueWeeklyHours>[0]) {
  let weeklySum = 0,
    monthDays = 0,
    contractDays = 0;
  const weeklyHours: string[] = [];
  let weeklyHoursSince: string | null = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    monthDays++;
    const hours = dueWeeklyHours(contractOn(d));
    if (!hours) continue;
    contractDays++;
    weeklySum += Math.round(Number(hours) * 60);
    if (weeklyHours.at(-1) === hours) continue;
    if (weeklyHours.length) weeklyHoursSince = d;
    weeklyHours.push(hours);
  }
  return { weeklySum, monthDays, contractDays, weeklyHours, weeklyHoursSince };
}

/** Semaine entière avant l'embauche ou après le départ : rien n'y est attendu, elle n'est pas listée (tour 184). */
const underContract = (monday: string, contractOn: (d: string) => unknown) => weekDates(monday).some(contractOn);

/** Heures du mois `ym` (AAAA-MM) du salarié connecté, semaines publiées seulement. */
export async function myMonthHours(ctx: AccessContext, ym: string, dbx: DB = defaultDb): Promise<MyMonthHours | null> {
  assertPermission(ctx, "self.view");
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error("Mois au format AAAA-MM");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  await requireOwnEstablishment(ctx, me, dbx);
  const from = `${ym}-01`,
    to = lastDayOf(ym);
  const firstMonday = mondayOf(from),
    lastSunday = addDays(mondayOf(to), 6);
  const W = schema.planningWeeks;
  const [weeks, shifts, absences, contracts, clock, transfers, told, places] = await allFor(dbx, [
    () =>
      dbx
        .select({
          est: W.establishmentId,
          weekStart: W.weekStart,
          publishedAt: W.publishedAt,
          teams: W.publishedTeams,
        })
        .from(W)
        .where(
          and(
            // Toutes les semaines de l'organisation : un shift en prêt suit la publication du restaurant où il est.
            eq(W.organizationId, ctx.organizationId),
            gte(W.weekStart, firstMonday),
            lte(W.weekStart, to),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            eq(schema.shifts.employeeId, me.id),
            expectedShift(),
            gte(schema.shifts.date, firstMonday),
            lte(schema.shifts.date, lastSunday),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            eq(schema.planningAbsences.employeeId, me.id),
            gte(schema.planningAbsences.date, firstMonday),
            lte(schema.planningAbsences.date, lastSunday),
            absenceWhileEmployed(),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.employeeContracts)
        .where(inArray(schema.employeeContracts.employeeId, [me.id])),
    () =>
      dbx
        .select({
          est: schema.clockEvents.establishmentId,
          day: schema.clockEvents.day,
          kind: schema.clockEvents.kind,
          at: schema.clockEvents.at,
          status: schema.clockEvents.status,
          mealTaken: schema.clockEvents.mealTaken,
        })
        .from(schema.clockEvents)
        .where(
          and(
            eq(schema.clockEvents.organizationId, ctx.organizationId),
            eq(schema.clockEvents.employeeId, me.id),
            gte(schema.clockEvents.day, firstMonday),
            lte(schema.clockEvents.day, lastSunday),
          ),
        )
        .orderBy(asc(schema.clockEvents.at)),
    () => employeeTransfers(ctx.organizationId, dbx, me.id),
    () => weeksTold(me, firstMonday, to, dbx),
    () =>
      dbx
        .select({
          id: schema.establishments.id,
          postalCode: schema.establishments.postalCode,
          companyId: schema.establishments.companyId,
        })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, ctx.organizationId)),
  ]);
  const open = (est: string, monday: string, team: string) =>
    weeks.some((w) => w.est === est && w.weekStart === monday && w.publishedAt && (!w.teams || w.teams.includes(team)));
  // Après une mutation, les semaines d'avant suivent la publication de l'ancien restaurant (C02-096).
  const home = (d: string) => homeOn(transfers, me, d);
  // Changé d'équipe depuis : une semaine reçue avant reste la sienne (tour 157).
  const mineOpen = (est: string, monday: string) =>
    open(est, monday, me.team) ||
    (told.has(est, monday) && weeks.some((w) => w.est === est && w.weekStart === monday && w.publishedAt));
  const shown = (d: string) => mineOpen(home(d), mondayOf(d));
  // Shift en prêt : visible quand l'autre restaurant a publié (même règle que Mon planning), pas quand le sien l'a fait.
  const shownShift = (s: (typeof shifts)[number]) =>
    s.establishmentId === home(s.date) ? shown(s.date) : open(s.establishmentId, mondayOf(s.date), s.team);
  const contractOn = (d: string) =>
    contracts.filter((c) => isActiveOn(c, d)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0] ?? null;

  // Journée par journée et par restaurant (un service en prêt se pointe là où il a lieu), comme la préparation de la paie.
  const days: {
    date: string;
    est: string;
    validated: number;
    clocked: number;
    planned: number;
    night: number;
    meals: number;
  }[] = [];
  const holidays: MyHoliday[] = [];
  const groups = new Set([
    ...shifts.map((s) => `${s.date}|${s.establishmentId}`),
    ...clock.map((e) => `${e.day}|${e.est}`),
  ]);
  for (const key of groups) {
    const [date, est] = key.split("|") as [string, string];
    const all = shifts.filter((s) => s.date === date && s.establishmentId === est);
    const visible = all.filter(shownShift);
    const events = clock.filter((e) => e.day === date && e.est === est);
    // Semaine pas encore publiée : seules les heures déjà faites comptent, jamais le brouillon.
    const h = visible.length
      ? chooseDayMinutes(visible, events, { plannedFallback: "any" })
      : chooseDayMinutes(all, events, { plannedFallback: "published", published: false });
    // Journée en partie validée et sans pointage : les services validés restent dans « Validées », semaine publiée ou non (C02-293).
    const kept = visible.length ? visible : all;
    if (!h.method && !kept.some((s) => s.validatedAt)) continue;
    const real = kept.reduce((n, s) => n + (realWorkedMinutes(s) ?? 0), 0);
    // Journée en partie validée, semaine pas publiée : ses seules heures comptées sont celles des services validés.
    const counted = h.method ? h : { method: "validated" as const, minutes: real };
    const services = h.method ? kept : kept.filter((s) => s.validatedAt);
    if (counted.minutes > 0) {
      const department = departmentOf(places.find((x) => x.id === est)?.postalCode);
      const next = addDays(date, 1);
      const onDay = publicHolidayOn(date, department),
        onNext = publicHolidayOn(next, department);
      const late = onNext ? dayMinutesAfterMidnight(date, services, events, counted) : 0;
      if (onDay) holidays.push({ date, label: onDay, minutes: counted.minutes, eve: false, day: date });
      if (onNext && late > 0) holidays.push({ date: next, label: onNext, minutes: late, eve: true, day: date });
    }
    days.push({
      night: dayNightMinutes(services, events, counted),
      meals: dayMeals(services, events, h.method ? h : { ...h, method: "validated" }),
      date,
      est,
      validated: h.method === "clock" ? 0 : real,
      clocked: h.method === "clock" ? h.minutes : 0,
      planned: h.method === "planning" ? h.minutes - real : 0,
    });
  }
  const minutesOf = (d: (typeof days)[number]) => d.validated + d.clocked + d.planned;
  const inMonth = days.filter((d) => d.date >= from && d.date <= to);
  const validated = inMonth.reduce((n, d) => n + d.validated, 0);
  const planned = inMonth.reduce((n, d) => n + d.planned, 0);
  const clocked = inMonth.reduce((n, d) => n + d.clocked, 0);
  const workedDays = new Set(inMonth.filter((d) => minutesOf(d) > 0).map((d) => d.date)).size;
  const absByKind = new Map<string, number>();
  const seen = absences.filter((a) => a.date >= from && a.date <= to && shown(a.date));
  for (const a of seen) absByKind.set(a.kind, (absByKind.get(a.kind) ?? 0) + (a.part === "journee" ? 1 : 0.5));
  // Une semaine de congés posée en entier affichait « 7 j » quand le solde en perd 6 (tour 152) ; même texte qu'en paie.
  const paidLeave = seen.filter((a) => a.kind === "conge_paye");
  const counted = paidLeave.length ? cpCounted(paidLeave, await myLeaveUnit(ctx, me.establishmentId, dbx)) : null;
  const { weeklySum, monthDays, contractDays, weeklyHours, weeklyHoursSince } = contractHoursOf(from, to, contractOn);

  const weekRows: MyWeekHours[] = [];
  for (let m = firstMonday; m <= to; m = addDays(m, 7)) {
    const mine = shifts.filter((s) => mondayOf(s.date) === m && shownShift(s));
    // Semaine de la mutation : complète quand les deux restaurants l'ont publiée.
    const complete = weekDates(m).every(shown);
    const published = complete || mine.length > 0;
    // Une semaine de congés affichait « - 35 h » au salarié, quand son responsable voyait un écart nul (C02-095).
    const due = weekDue(
      weekDates(m),
      (d) => contractOn(d) ?? undefined,
      absences.filter((a) => mondayOf(a.date) === m),
    );
    weekRows.push({
      monday: m,
      label: `S${isoWeekNumber(m)}`,
      published,
      minutes: days.filter((d) => mondayOf(d.date) === m).reduce((n, d) => n + minutesOf(d), 0),
      // Seulement un shift en prêt, son restaurant n'a pas publié : pas d'écart au contrat, la semaine n'est pas complète.
      contract: complete && due !== "inconnu" ? due : null,
    });
  }
  const listed = contracts.length
    ? weekRows.filter((w) => w.minutes > 0 || underContract(w.monday, contractOn))
    : weekRows;
  holidays.sort((a, b) => a.date.localeCompare(b.date) || Number(b.eve) - Number(a.eve));
  const inCalendar = (d: { day: string }) => d.day >= from && d.day <= to;
  const payWeeks = weekRows.filter((w) => w.monday >= from);
  const payDays = days.filter((d) => d.date >= payWeeks[0]!.monday);
  const own = places.find((x) => x.id === home(to));
  // Une autre société du groupe est un autre employeur : ses heures ne s'ajoutent pas au seuil.
  const sameEmployer = days
    .filter((d) => places.find((x) => x.id === d.est)?.companyId === own?.companyId)
    .map((d) => ({ date: d.date, minutes: minutesOf(d), planned: d.planned }));
  const finished = payWeeks.map((w) => w.monday).filter((m) => addDays(m, 6) < todayParis());
  // Réglages de ce mois-là : une année finie garde sa bande d'heures, comme sur la paie (C07-269).
  const rules = await restRules(ctx.organizationId, dbx);
  const banked = !!own && rules.bankOn(own.id, payWeeks[0]!.monday);
  const beyond = own && !banked ? beyondContract(finished, sameEmployer, contractOn, absences) : null;
  if (beyond?.overtime) beyond.asRest = rules.restOn(home(to), ym);
  return {
    month: ym,
    label: monthLabel(ym),
    validated,
    planned,
    total: validated + planned + clocked,
    contractMonth: contractDays ? Math.round((weeklySum * 52) / (12 * monthDays)) : null,
    contractPartial: contractDays > 0 && contractDays < monthDays,
    weeklyHours,
    weeklyHoursSince,
    workedDays,
    absences: [...absByKind]
      .map(([kind, days]) => ({
        kind,
        label: absenceLabel(kind),
        days,
        counted: kind === "conge_paye" && counted && !counted.eq(String(days)) ? counted.toString() : null,
      }))
      .sort((a, b) => b.days - a.days),
    weeks: listed,
    night: inMonth.reduce((n, d) => n + d.night, 0),
    holidays: holidays.filter(inCalendar),
    pay: {
      from: payWeeks[0]!.monday,
      to: addDays(payWeeks.at(-1)!.monday, 6),
      minutes: payWeeks.reduce((n, w) => n + w.minutes, 0),
      night: payDays.reduce((n, d) => n + d.night, 0),
      meals: payDays.reduce((n, d) => n + d.meals, 0),
      holidays: holidays.filter((h) => h.day >= payWeeks[0]!.monday && !inCalendar(h)),
      places: [...new Set(payDays.filter((d) => minutesOf(d) > 0).map((d) => d.est))],
    },
    beyond,
    unpublished: listed.filter((w) => !w.published).length,
    clocked,
  };
}

/**
 * Heures d'une semaine, les mêmes que dans « Mes heures » : validées, sinon pointées, sinon prévues. `month` : le mois déjà
 * lu par la page, relu seulement pour une semaine passée d'un autre mois (à venir, seul le prévu existe : null).
 */
export async function myWeekMinutes(
  ctx: AccessContext,
  monday: string,
  opts: { month?: MyMonthHours | null; today?: string } = {},
  dbx: DB = defaultDb,
): Promise<number | null> {
  assertPermission(ctx, "self.view");
  const known = opts.month?.weeks.find((w) => w.monday === monday);
  if (known) return known.minutes;
  if (monday >= mondayOf(opts.today ?? todayParis())) return null;
  const month = await myMonthHours(ctx, monday.slice(0, 7), dbx);
  return month?.weeks.find((w) => w.monday === monday)?.minutes ?? null;
}

/**
 * Semaines comptées 0 h par la bande sans planning reçu ni pointage (tour 205) : le retard qu'elles creusent vient peut-être
 * d'un planning jamais publié. Le calcul reste celui du responsable, le salarié sait seulement d'où vient l'écart.
 */
async function blankWeeks(
  ctx: AccessContext,
  me: NonNullable<Awaited<ReturnType<typeof myEmployee>>>,
  weeks: readonly { monday: string; base: number; done: number }[],
  dbx: DB,
) {
  const empty = weeks.filter((w) => w.done === 0 && w.base > 0).map((w) => w.monday);
  if (!empty.length) return 0;
  const W = schema.planningWeeks;
  const rows = await dbx
    .select({ monday: W.weekStart, publishedAt: W.publishedAt, teams: W.publishedTeams })
    .from(W)
    .where(
      and(
        eq(W.organizationId, ctx.organizationId),
        eq(W.establishmentId, me.establishmentId),
        inArray(W.weekStart, empty),
      ),
    );
  const told = await weeksTold(me, empty[0]!, empty.at(-1)!, dbx);
  const known = new Set(
    rows.filter((r) => r.publishedAt && (!r.teams || r.teams.includes(me.team))).map((r) => r.monday),
  );
  return empty.filter((m) => !known.has(m) && !told.has(me.establishmentId, m)).length;
}

/**
 * Compteurs du salarié connecté : heures du mois, bande d'heures (si activée pour son établissement) et congés.
 * Bande d'heures arrêtée à la fin de la semaine en cours si elle est publiée pour lui, sinon à dimanche dernier.
 */
export async function myCounters(
  ctx: AccessContext,
  opts: { month?: string; today?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "self.view");
  const today = opts.today ?? todayParis();
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const month = await myMonthHours(ctx, opts.month ?? today.slice(0, 7), dbx);
  const W = schema.planningWeeks;
  const [cur] = await dbx
    .select({ publishedAt: W.publishedAt, teams: W.publishedTeams })
    .from(W)
    .where(
      and(
        eq(W.organizationId, ctx.organizationId),
        eq(W.establishmentId, me.establishmentId),
        eq(W.weekStart, mondayOf(today)),
      ),
    );
  const monday = mondayOf(today);
  const thisWeekVisible =
    !!cur?.publishedAt &&
    (!cur.teams ||
      cur.teams.includes(me.team) ||
      (await weeksTold(me, monday, monday, dbx)).has(me.establishmentId, monday));
  const bankAsOf = thisWeekVisible ? today : addDays(mondayOf(today), -1);
  const [bank, leave] = await Promise.all([myHourBank(ctx, me, bankAsOf, dbx), myLeaveBalance(ctx, { today }, dbx)]);
  // Le compteur repart au premier lundi de janvier : ce qui restait de l'an passé se lit encore jusqu'en mars (tour 191).
  const bankFrom = hourBankYearStart(hourBankYear(bankAsOf));
  const ended =
    bank && bankAsOf < `${hourBankYear(bankAsOf)}-04-01` ? await myHourBank(ctx, me, addDays(bankFrom, -1), dbx) : null;
  const bankUntil = addDays(mondayOf(bankAsOf), 6);
  const blank = bank
    ? await blankWeeks(
        ctx,
        me,
        bank.weeks.filter((w) => w.monday <= mondayOf(bankAsOf)),
        dbx,
      )
    : 0;
  return {
    employeeId: me.id,
    month,
    bank: bank
      ? {
          balance: bank.balance,
          daysToPost: bank.daysToPost,
          year: hourBankYear(bankAsOf),
          opening: bank.opening,
          previous: ended?.balance ? { balance: ended.balance, reported: bank.opening } : null,
          // Une correction datée après ce solde n'y est pas encore.
          corrections: bank.adjustments
            .filter((a) => a.kind === "correction" && a.effectiveDate <= bankUntil)
            .reduce((n, a) => n + a.minutes, 0),
          reportedOut: bank.reportedOut,
          until: bankUntil,
          blank,
          contractMinutes: bank.contractMinutes,
          weeks: bank.weeks
            .filter((w) => w.monday <= mondayOf(bankAsOf))
            .slice(-8)
            .reverse()
            .map((w) => ({
              monday: w.monday,
              label: w.label,
              base: w.base,
              done: w.done,
              diff: w.diff,
              balance: w.balance,
            })),
        }
      : null,
    leave,
  };
}
