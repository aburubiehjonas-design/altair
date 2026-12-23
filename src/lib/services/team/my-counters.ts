/**
 * « Mes heures » (v0.395, lot RH E, regard du salarié) : dans l'appli « Mon planning », le salarié voit en direct ses heures
 * du mois, son compteur de bande d'heures et ses congés. Uniquement sa fiche et les semaines publiées pour son équipe :
 * un brouillon du responsable n'apparaît jamais. Heures d'un shift validé = heures réelles, sinon heures prévues.
 * Indicateurs de suivi établis à partir du planning : le bulletin de paie fait foi.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { isActiveOn } from "@/lib/team/hr";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { absenceLabel, addDays, isoWeekNumber, mondayOf, realWorkedMinutes, workedMinutes } from "@/lib/team/planning";
import { myEmployee, todayParis } from "@/lib/services/team/employee-space";
import { myHourBank } from "@/lib/services/team/hour-bank";
import { myLeaveBalance } from "@/lib/services/team/leave";
import { requireEstablishment } from "@/lib/services/core/scope";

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
  /** Base hebdomadaire du contrat (minutes), null si inconnue. */
  contract: number | null;
}
export interface MyMonthHours {
  month: string;
  label: string;
  /** Heures validées par le responsable (heures réelles). */
  validated: number;
  /** Heures prévues pas encore validées (passées ou à venir). */
  planned: number;
  total: number;
  /** Heures du contrat mensualisées (base × 52 / 12), null sans contrat horaire. */
  contractMonth: number | null;
  weeklyHours: string | null;
  workedDays: number;
  absences: { kind: string; label: string; days: number }[];
  weeks: MyWeekHours[];
  /** Semaines du mois pas encore publiées (leurs heures prévues ne sont pas comptées). */
  unpublished: number;
  /**
   * Heures déjà faites dans une semaine pas encore publiée (audit RH du 21/12, RH-06) : services validés par le responsable
   * ou pointages enregistrés. Elles sont réelles, donc comptées dans le total, même si le planning n'est pas encore publié.
   */
  clocked: number;
}

/** Heures du mois `ym` (AAAA-MM) du salarié connecté, semaines publiées seulement. */
export async function myMonthHours(ctx: AccessContext, ym: string, dbx: DB = defaultDb): Promise<MyMonthHours | null> {
  assertPermission(ctx, "self.view");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error("Mois au format AAAA-MM");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  await requireEstablishment(ctx, me.establishmentId, dbx);
  const from = `${ym}-01`,
    to = lastDayOf(ym);
  const firstMonday = mondayOf(from),
    lastSunday = addDays(mondayOf(to), 6);
  const W = schema.planningWeeks;
  const [weeks, shifts, absences, contracts, clock] = await allFor(dbx, [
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
          day: schema.clockEvents.day,
          kind: schema.clockEvents.kind,
          at: schema.clockEvents.at,
          status: schema.clockEvents.status,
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
  ]);
  const open = (est: string, monday: string, team: string) =>
    weeks.some((w) => w.est === est && w.weekStart === monday && w.publishedAt && (!w.teams || w.teams.includes(team)));
  const shown = (d: string) => open(me.establishmentId, mondayOf(d), me.team);
  // Shift en prêt : visible quand l'autre restaurant a publié (même règle que Mon planning), pas quand le sien l'a fait.
  const shownShift = (s: (typeof shifts)[number]) =>
    s.establishmentId === me.establishmentId ? shown(s.date) : open(s.establishmentId, mondayOf(s.date), s.team);
  const shownDays = new Set(shifts.filter(shownShift).map((s) => s.date));
  const minutesOf = (s: (typeof shifts)[number]) => (s.validatedAt ? (realWorkedMinutes(s) ?? 0) : workedMinutes(s));
  const contractOn = (d: string) =>
    contracts.filter((c) => isActiveOn(c, d)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0] ?? null;

  const inMonth = shifts.filter((s) => s.date >= from && s.date <= to && shownShift(s));
  const validated = inMonth.filter((s) => s.validatedAt).reduce((n, s) => n + minutesOf(s), 0);
  const planned = inMonth.filter((s) => !s.validatedAt).reduce((n, s) => n + minutesOf(s), 0);
  // Semaines pas encore publiées : seules les heures déjà faites (validées ou pointées) comptent, jamais le brouillon.
  const doneByDay = new Map<string, number>();
  const draftDays = new Set([
    ...shifts.filter((s) => !shownShift(s)).map((s) => s.date),
    ...clock.filter((e) => !shown(e.day)).map((e) => e.day),
  ]);
  // Une journée déjà comptée par un shift visible ne l'est pas une seconde fois par ses pointages.
  for (const d of shownDays) draftDays.delete(d);
  for (const d of draftDays) {
    const h = chooseDayMinutes(
      shifts.filter((s) => s.date === d),
      clock.filter((e) => e.day === d),
      { plannedFallback: "published", published: false },
    );
    if (h.minutes > 0) doneByDay.set(d, h.minutes);
  }
  const clocked = [...doneByDay].filter(([d]) => d >= from && d <= to).reduce((n, [, m]) => n + m, 0);
  const workedDays = new Set([
    ...inMonth.filter((s) => minutesOf(s) > 0).map((s) => s.date),
    ...[...doneByDay.keys()].filter((d) => d >= from && d <= to),
  ]).size;
  const absByKind = new Map<string, number>();
  for (const a of absences) {
    if (a.date < from || a.date > to || !shown(a.date)) continue;
    absByKind.set(a.kind, (absByKind.get(a.kind) ?? 0) + (a.part === "journee" ? 1 : 0.5));
  }
  const ref =
    contractOn(to) ??
    contractOn(from) ??
    contracts.filter((c) => c.startDate <= to).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0] ??
    null;
  const weekly = ref?.weeklyHours ? Math.round(Number(ref.weeklyHours) * 60) : null;

  const weekRows: MyWeekHours[] = [];
  let unpublished = 0;
  for (let m = firstMonday; m <= to; m = addDays(m, 7)) {
    const mine = shifts.filter((s) => mondayOf(s.date) === m && shownShift(s));
    const published = shown(m) || mine.length > 0;
    if (!published) unpublished++;
    const c = contractOn(addDays(m, 6) > to ? to : addDays(m, 6)) ?? contractOn(m);
    weekRows.push({
      monday: m,
      label: `S${isoWeekNumber(m)}`,
      published,
      minutes:
        mine.reduce((n, s) => n + minutesOf(s), 0) +
        [...doneByDay].filter(([d]) => mondayOf(d) === m).reduce((n, [, x]) => n + x, 0),
      contract: c?.weeklyHours ? Math.round(Number(c.weeklyHours) * 60) : null,
    });
  }
  return {
    month: ym,
    label: monthLabel(ym),
    validated,
    planned,
    total: validated + planned + clocked,
    contractMonth: weekly === null ? null : Math.round((weekly * 52) / 12),
    weeklyHours: ref?.weeklyHours ?? null,
    workedDays,
    absences: [...absByKind]
      .map(([kind, days]) => ({ kind, label: absenceLabel(kind), days }))
      .sort((a, b) => b.days - a.days),
    weeks: weekRows,
    unpublished,
    clocked,
  };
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
  const thisWeekVisible = !!cur?.publishedAt && (!cur.teams || cur.teams.includes(me.team));
  const bankAsOf = thisWeekVisible ? today : addDays(mondayOf(today), -1);
  const [bank, leave] = await Promise.all([myHourBank(ctx, me, bankAsOf, dbx), myLeaveBalance(ctx, { today }, dbx)]);
  const bankUntil = addDays(mondayOf(bankAsOf), 6);
  return {
    month,
    bank: bank
      ? {
          balance: bank.balance,
          daysToPost: bank.daysToPost,
          until: bankUntil,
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
