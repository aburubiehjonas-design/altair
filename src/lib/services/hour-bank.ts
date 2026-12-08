/**
 * Bande d'heures (lissage annuel du temps de travail, v0.241) : réglage par établissement. Activée, chaque salarié est
 * payé sur la base de son contrat ; chaque semaine, l'écart entre les heures réalisées et la base du contrat s'ajoute à
 * un compteur individuel, remis à 0 au 1er janvier. Le gérant ramène le compteur vers 0 en posant des repos
 * « Récupération bande d'heures » (RB), qui ne dispensent pas des heures du contrat.
 *
 * Heures réalisées : shift validé (heures réelles), sinon planifié. Congés, arrêts, fériés… (absences qui dispensent du
 * contrat) comptent comme faits : 1/5 de la base hebdomadaire par journée, 1/10 par demi-journée. Le repos
 * hebdomadaire, l'indisponibilité, l'absence injustifiée et la récupération bande d'heures ne comptent pas.
 * Indicateur de gestion établi à partir du planning : le dispositif doit être prévu par un accord collectif.
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { isActiveOn } from "@/lib/team/hr";
import { PAID_ABSENCE_KINDS, addDays, isoWeekNumber, mondayOf, realWorkedMinutes, weekDates, workedMinutes } from "@/lib/team/planning";
import { gridStyle } from "@/lib/team/planning-month-pdf";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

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
  /** Code court de l'absence du jour (« CP », « RB »…), s'il y en a une. */
  absence: string | null;
}
export interface HourBankWeek {
  monday: string; label: string;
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
  id: string; name: string; team: string;
  /** Heures hebdomadaires du contrat en vigueur (minutes), null si inconnues. */
  contractMinutes: number | null;
  weeks: HourBankWeek[];
  /** Solde à la fin de la semaine de référence (minutes). */
  balance: number;
  /** Jours de RB (journée de 8 h) à poser pour revenir à 0 (solde positif), arrondi à la demi-journée supérieure. */
  daysToPost: number;
}

const absenceShortCode = (kind: string) => gridStyle(kind).code;

export async function hourBankEnabled(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const [e] = await dbx.select({ on: schema.establishments.hourBank }).from(schema.establishments)
    .where(and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, establishmentId)));
  return e?.on ?? false;
}

/** Active ou désactive la bande d'heures pour un établissement (droit de gérer l'équipe). */
export async function setHourBank(ctx: AccessContext, establishmentId: string, on: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const before = await hourBankEnabled(ctx, establishmentId, dbx);
  await dbx.update(schema.establishments).set({ hourBank: on })
    .where(and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, establishmentId)));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: on ? "hour_bank.enable" : "hour_bank.disable",
    entityType: "establishment", entityId: establishmentId, before: { hourBank: before }, after: { hourBank: on } });
}

/**
 * Compteurs de l'année de `asOf` pour les salariés de l'établissement : semaines du lundi de la première semaine
 * planifiée (shift ou absence) jusqu'à la semaine de `asOf` incluse, ou jusqu'à la dernière semaine planifiée si
 * `includePlanned` (pour voir le solde prévu). Solde de référence : fin de la semaine de `asOf`.
 */
export async function hourBankBalances(ctx: AccessContext, establishmentId: string, asOf: string, opts: { includePlanned?: boolean; employeeId?: string } = {}, dbx: DB = defaultDb): Promise<HourBankEmployee[]> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const year = asOf.slice(0, 4), yearStart = `${year}-01-01`, yearEnd = `${year}-12-31`;
  const emps = (await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId))))
    .filter((e) => !opts.employeeId || e.id === opts.employeeId);
  const ids = emps.map((e) => e.id);
  if (!ids.length) return [];
  const [contracts, shifts, absences] = await allFor(dbx, [
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () => dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), inArray(schema.shifts.employeeId, ids), gte(schema.shifts.date, yearStart), lte(schema.shifts.date, yearEnd))),
    () => dbx.select().from(schema.planningAbsences).where(and(eq(schema.planningAbsences.organizationId, ctx.organizationId), inArray(schema.planningAbsences.employeeId, ids),
      gte(schema.planningAbsences.date, yearStart), lte(schema.planningAbsences.date, yearEnd)))]);
  const refMonday = mondayOf(asOf);
  const out: HourBankEmployee[] = [];
  for (const e of emps) {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const mine = shifts.filter((s) => s.employeeId === e.id), abs = absences.filter((a) => a.employeeId === e.id);
    const dates = [...mine.map((s) => s.date), ...abs.map((a) => a.date)].sort();
    const current = own.filter((c) => isActiveOn(c, asOf) || c.startDate <= asOf).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0];
    const contractMinutes = current?.weeklyHours ? Math.round(Number(current.weeklyHours) * 60) : null;
    if (!dates.length) {
      if (!e.archivedAt && current && (current.endDate === null || current.endDate >= yearStart)) out.push({ id: e.id, name: `${e.firstName} ${e.lastName}`, team: e.team, contractMinutes, weeks: [], balance: 0, daysToPost: 0 });
      continue;
    }
    const lastMonday = opts.includePlanned ? [refMonday, mondayOf(dates.at(-1)!)].sort().at(-1)! : refMonday;
    const weeks: HourBankWeek[] = [];
    let balance = 0, refBalance = 0;
    for (let m = mondayOf(dates[0]!); m <= lastMonday; m = addDays(m, 7)) {
      const days = weekDates(m).filter((d) => d >= yearStart && d <= yearEnd);
      const c = days.map((d) => own.find((x) => isActiveOn(x, d))).find(Boolean);
      if (!c?.weeklyHours) continue;
      const weekly = Math.round(Number(c.weeklyHours) * 60);
      const covered = days.filter((d) => isActiveOn(c, d)).length;
      const base = Math.round((weekly * covered) / 7);
      const inWeek = (d: string) => days.includes(d);
      const worked = mine.filter((s) => inWeek(s.date)).reduce((n, s) => n + (s.validatedAt ? realWorkedMinutes(s) ?? 0 : workedMinutes(s)), 0);
      const excusedTenths = abs.filter((a) => inWeek(a.date) && PAID_ABSENCE_KINDS.has(a.kind)).reduce((n, a) => n + (a.part === "journee" ? 2 : 1), 0);
      const done = worked + Math.round((weekly * excusedTenths) / 10);
      const rbDays = abs.filter((a) => inWeek(a.date) && a.kind === "recup_bande").reduce((n, a) => n + (a.part === "journee" ? 1 : 0.5), 0);
      balance += done - base;
      if (m <= refMonday) refBalance = balance;
      const dayList: HourBankDay[] = weekDates(m).map((d) => {
        const w = mine.filter((s) => s.date === d).reduce((n, s) => n + (s.validatedAt ? realWorkedMinutes(s) ?? 0 : workedMinutes(s)), 0);
        const a = abs.find((x) => x.date === d);
        const credit = a && PAID_ABSENCE_KINDS.has(a.kind) && inWeek(d) ? Math.round((weekly * (a.part === "journee" ? 2 : 1)) / 10) : 0;
        return { date: d, done: inWeek(d) ? w + credit : 0, absence: a ? absenceShortCode(a.kind) : null };
      });
      weeks.push({ monday: m, label: `S${isoWeekNumber(m)}`, base, done, diff: done - base, balance, rbDays, days: dayList });
    }
    // Une journée de récupération vaut 8 h (porteur, 2026-12-08), quelle que soit la durée du contrat.
    const daysToPost = refBalance > 0 ? Math.ceil((refBalance / HOUR_BANK_DAY_MINUTES) * 2) / 2 : 0;
    out.push({ id: e.id, name: `${e.firstName} ${e.lastName}`, team: e.team, contractMinutes, weeks, balance: refBalance, daysToPost });
  }
  return out.sort((a, b) => a.team.localeCompare(b.team, "fr") || a.name.localeCompare(b.name, "fr"));
}

/** Fin d'année : à partir du 1er novembre, un solde non nul est à ramener à 0 avant le 1er janvier. */
export const hourBankYearEndAlert = (asOf: string) => asOf.slice(5) >= "11-01";
