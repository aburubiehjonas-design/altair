/**
 * Sous-menu RH (v0.295) : lectures calculées seules depuis les fiches, contrats, planning, demandes et compteurs.
 * Aucune saisie : « À surveiller », congés payés mois par mois, absences du mois. Droit team.view ; les données
 * réservées (titre de séjour, visite médicale) seulement avec team.sensitive.
 */
import { seesAbsenceReason, withVisibleKinds } from "@/lib/team/absence-privacy";
import { and, desc, eq, getTableColumns, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed } from "@/lib/services/team/expected-shifts";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { allFor, isTransaction } from "@/lib/db/concurrency";
import { isEmployment, movesBetween } from "@/lib/team/embauches";
import { isActiveOn } from "@/lib/team/hr";
import { addDays, mondayOf, workedMinutes } from "@/lib/team/planning";
import { stillUseful } from "@/lib/services/team/employee-demandes";
import { sickReturnsTold } from "@/lib/services/team/sick-return";
import { cpCounted, type LeaveUnit } from "@/lib/team/leave";
import { dayRateYear, holidayRights, nightWorkersForVisits } from "@/lib/services/team/holiday-rights";
import { studentHours } from "@/lib/services/team/student-hours";
import { employeeWorkPermits } from "@/lib/team/work-permits";
import {
  SICKNESS_KINDS,
  absenteeismRate,
  cpMonthRow,
  monthEndOf,
  sortWatchItems,
  watchItems,
  type CpMonthRow,
  type WatchEmployee,
  type WatchItem,
} from "@/lib/team/rh";
import { hourBankBalances, hourBankYearEndAlert } from "@/lib/services/team/hour-bank";
import { renewedTrialEnds, trialBreakLetters } from "@/lib/services/team/trial-renewals";
import { requireEstablishment } from "@/lib/services/core/scope";

import {
  archivedContracts,
  baseData,
  handedContracts,
  leaveUnit,
  watchReads,
} from "@/lib/services/team/rh-suivi-lectures";
import { planningAndHoursItems } from "@/lib/services/team/rh-suivi-planning";
import {
  comingEmployee,
  currentOf,
  fullName,
  presentEmployee,
  type Contract,
  type WatchFacts,
} from "@/lib/services/team/rh-suivi-salarie";

export interface RhKpis {
  /** Salariés sous contrat : ni stagiaire, ni dirigeant non salarié (C02-257). */
  inContract: number;
  entries: number;
  exits: number;
  absenteeism: string | null;
  plannedWeekMinutes: number;
}

/** Voir rhWatch : la promesse est attendue plus loin, son échec y remonte. */
const handledByAwaitBelow = () => {};

/** Onglet « À surveiller » : alertes du jour et chiffres clés du mois. */
export async function rhWatch(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  /** Échéances des salariés seulement, sans les alertes du planning ni les heures à confirmer (rappels du matin). */
  opts: { staffOnly?: boolean } = {},
): Promise<{ items: WatchItem[]; kpis: RhKpis; hourBank: boolean }> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const sensitive = hasPermission(ctx, "team.sensitive");
  // Audit vitesse du 21/12 : alertes du planning et heures du mois lues en même temps que le reste (indépendantes),
  // au lieu d'attendre la fin de tout le calcul ; l'erreur éventuelle remonte au même endroit qu'avant (await plus bas).
  // Dans une transaction (une seule connexion), tout reste lu à la suite, comme allFor.
  const early = isTransaction(dbx) || opts.staffOnly ? null : planningAndHoursItems(ctx, establishmentId, today, dbx);
  // Pas d'échec avalé (ARC-11) : ce gestionnaire évite seulement « rejet non géré » pendant l'attente ; le même
  // échec est relancé par l'await de `early` plus bas.
  early?.catch(handledByAwaitBelow);
  const { emps, ids, contracts } = await baseData(ctx, establishmentId, dbx);
  const monthStart = `${today.slice(0, 7)}-01`,
    monthEnd = monthEndOf(today.slice(0, 7)),
    monday = mondayOf(today);
  const [absences, adjustments, pendingSigs, weekShifts, unit, bankOn] = await watchReads(
    ctx,
    establishmentId,
    ids,
    monday,
    dbx,
  );
  const told = seesAbsenceReason(ctx) ? await sickReturnsTold(ctx, ids, dbx) : null;
  const bank = bankOn ? await hourBankBalances(ctx, establishmentId, today, { includePlanned: true }, dbx) : [];

  const gone = await archivedContracts(ctx, establishmentId, monthStart, monthEnd, dbx);

  const renewals = await renewedTrialEnds(ctx.organizationId, contracts, dbx);
  // Le renvoi d'un salarié ne se montre qu'à ceux qui gèrent les contrats.
  const breaks = hasPermission(ctx, "team.manage")
    ? await trialBreakLetters(
        ctx.organizationId,
        contracts.map((c) => c.id),
        addDays(today, -60),
        dbx,
      )
    : new Map<string, string>();
  const cdd = hasPermission(ctx, "team.manage") ? await handedContracts(ctx, contracts, today, dbx) : null;
  // Fériés de l'an dernier : rappelés en janvier et en juin seulement, donc lus ces deux mois-là (C02-229).
  const holidays = ["01", "06"].includes(today.slice(5, 7))
    ? await holidayRights(ctx, contracts, absences, today, dbx)
    : null;
  const students = sensitive
    ? await studentHours(
        ctx,
        emps.flatMap((e) => {
          const cur = currentOf(
            contracts.filter((c) => c.employeeId === e.id),
            today,
          );
          return cur ? [{ id: e.id, contractKind: cur.kind, permits: employeeWorkPermits(e) }] : [];
        }),
        today,
        dbx,
      )
    : null;
  // Visite médicale tous les 3 ans pour un travailleur de nuit (C02-265) ; l'alerte commence 30 jours avant.
  const nights = sensitive ? await nightWorkersForVisits(ctx, emps, today, addDays(today, 31), dbx) : null;
  const dayRates = await dayRateYear(ctx, contracts, absences, today, dbx);
  const facts: WatchFacts = {
    today,
    sensitive,
    unit,
    absences,
    adjustments,
    pendingSigs,
    bank,
    told,
    renewals,
    breaks,
    cdd,
    holidays,
    students,
    nights,
    dayRates,
  };
  const list: WatchEmployee[] = [];
  let entries = 0,
    exits = 0,
    contractDays = 0,
    absentHalf = 0;
  const count = (own: readonly Contract[]) => {
    const moved = movesBetween(own, monthStart, monthEnd);
    if (moved.entries.length) entries++;
    if (moved.exits.length) exits++;
  };
  /**
   * Absentéisme : jours sous contrat de travail du 1er du mois à aujourd'hui, et demi-journées d'arrêt de ces mêmes jours
   * (maladie, AT, trajet, maladie pro ; C12-192). Ni stagiaire ni dirigeant non salarié, comme les « salariés en contrat ».
   */
  const countSick = (own: readonly Contract[], posted: readonly SickRow[]) => {
    const jobs = own.filter((c) => isEmployment(c.kind));
    const under = (d: string) => jobs.some((c) => isActiveOn(c, d));
    for (let d = monthStart; d <= today; d = addDays(d, 1)) if (under(d)) contractDays++;
    for (const a of posted)
      if (a.employeeId === own[0]?.employeeId && a.date >= monthStart && a.date <= today && under(a.date))
        if (SICKNESS_KINDS.has(a.kind)) absentHalf += a.part === "journee" ? 2 : 1;
  };
  // Partis ce mois-ci : leurs jours d'arrêt et leurs jours sous contrat comptent toujours dans le mois (C02-283).
  const goneIds = [...new Set(gone.map((c) => c.employeeId))];
  const goneSick = await monthAbsences(ctx, goneIds, monthStart, today, dbx);
  for (const id of goneIds) {
    const own = gone.filter((c) => c.employeeId === id);
    count(own);
    countSick(own, goneSick);
  }
  for (const e of emps) {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const cur = currentOf(own, today);
    count(own);
    countSick(own, absences);
    if (!cur) continue;
    list.push(presentEmployee(e, own, cur, facts));
  }
  // Upcoming contracts (embauche à venir) : DPAE à faire avant le premier jour.
  for (const e of emps) {
    const own = contracts.filter((c) => c.employeeId === e.id);
    if (currentOf(own, today)) continue;
    const coming = comingEmployee(e, own, today, sensitive);
    if (coming) list.push(coming);
  }
  const items = watchItems(list, today, {
    sensitive,
    yearEndBank: bankOn && hourBankYearEndAlert(today),
    establishmentId,
  });
  // Audit RH du 21/12 (RH-08) : « À faire » disait « Rien à surveiller » pendant que le planning avait des alertes légales
  // et que la fin de mois montrait des heures non confirmées. Elles sont reprises ici ; rien n'est bloqué.
  if (!opts.staffOnly) items.push(...(await (early ?? planningAndHoursItems(ctx, establishmentId, today, dbx))));
  sortWatchItems(items);
  return {
    items,
    hourBank: bankOn,
    kpis: {
      inContract: list.filter((x) => x.contract && isEmployment(x.contract.kind)).length,
      entries,
      exits,
      absenteeism: absenteeismRate(absentHalf, contractDays),
      plannedWeekMinutes: weekShifts.reduce((n, s) => n + workedMinutes(s), 0),
    },
  };
}

type SickRow = { employeeId: string; date: string; kind: string; part: string };

/** Absences posées entre deux dates pour ces salariés. */
async function monthAbsences(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB): Promise<SickRow[]> {
  const A = schema.planningAbsences;
  if (!ids.length) return [];
  return dbx
    .select({ employeeId: A.employeeId, date: A.date, kind: A.kind, part: A.part })
    .from(A)
    .where(
      and(eq(A.organizationId, ctx.organizationId), inArray(A.employeeId, ids), gte(A.date, from), lte(A.date, to)),
    );
}

export interface CpMonthLine {
  id: string;
  name: string;
  subtitle: string;
  row: CpMonthRow;
}

/** Onglet « Congés payés » : chaque salarié vu à la fin du mois choisi (passé : réel ; en cours et à venir : projection). */
export async function cpMonthly(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ unit: LeaveUnit; lines: CpMonthLine[] }> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) month = today.slice(0, 7);
  const last = monthEndOf(month),
    first = `${month}-01`;
  const { emps, ids, contracts } = await baseData(ctx, establishmentId, dbx, { from: first, to: last });
  const unit = await leaveUnit(ctx, establishmentId, dbx);
  if (!ids.length) return { unit, lines: [] };
  const [absences, adjustments] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, ids),
            absenceWhileEmployed(),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.leaveAdjustments)
        .where(
          and(
            eq(schema.leaveAdjustments.organizationId, ctx.organizationId),
            inArray(schema.leaveAdjustments.employeeId, ids),
          ),
        ),
  ] as const);
  const lines: CpMonthLine[] = [];
  for (const e of emps) {
    const own = contracts.filter((c) => c.employeeId === e.id);
    // Salariés sous contrat pendant le mois choisi (ou aujourd'hui pour un mois à venir).
    const ref = own
      .filter((c) => c.startDate <= last && (!c.endDate || c.endDate >= first))
      .sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0];
    if (!ref || ["extra", "stage", "dirigeant"].includes(ref.kind)) continue;
    const row = cpMonthRow({
      contracts: own.map((c) => ({
        kind: c.kind,
        startDate: c.startDate,
        endDate: c.endDate,
        weeklyHours: c.weeklyHours,
      })),
      absences: absences
        .filter((a) => a.employeeId === e.id)
        .map((a) => ({ date: a.date, kind: a.kind, part: a.part })),
      adjustments: adjustments
        .filter((a) => a.employeeId === e.id)
        .map((a) => ({ id: a.id, date: a.effectiveDate, counter: a.counter, amount: a.amount, reason: a.reason })),
      unit,
      today,
      month,
    });
    const h =
      ref.timeMeasure === "jours"
        ? "forfait en jours"
        : ref.weeklyHours
          ? `${String(Number(ref.weeklyHours)).replace(".", ",")} h`
          : "";
    const gone = e.archivedAt && ref.endDate ? `parti le ${ref.endDate.slice(8)}/${ref.endDate.slice(5, 7)}` : "";
    lines.push({ id: e.id, name: fullName(e), subtitle: [ref.position, h, gone].filter(Boolean).join(" · "), row });
  }
  return { unit, lines: lines.sort((a, b) => a.name.localeCompare(b.name, "fr")) };
}

export interface AbsenceMonthLine {
  id: string;
  name: string;
  byKind: Record<string, number>;
  total: number;
  /** Congés payés décomptés du solde, en jours (« 6 » pour une semaine posée en entier). */
  cpCounted: string;
}

/** Absences d'un mois entier, pour l'onglet « Absences ». */
export const absencesOfMonth = (ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) =>
  absencesOfPeriod(ctx, establishmentId, { from: `${month}-01`, to: monthEndOf(month) }, dbx);

/** Onglet « Absences » : jours d'absence de la période par salarié et par type (demi-journée = 0,5), et demandes en attente. */
export async function absencesOfPeriod(
  ctx: AccessContext,
  establishmentId: string,
  { from: first, to: last }: { from: string; to: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const { emps, ids } = await baseData(ctx, establishmentId, dbx, { from: first, to: last });
  if (!ids.length)
    return {
      lines: [] as AbsenceMonthLine[],
      kinds: [] as string[],
      pending: [] as {
        id: string;
        employeeId: string;
        name: string;
        kind: string;
        startDate: string;
        endDate: string;
        createdAt: Date;
      }[],
    };
  const [allAbsences, allRequests, unit] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, ids),
            absenceWhileEmployed(),
            gte(schema.planningAbsences.date, first),
            lte(schema.planningAbsences.date, last),
          ),
        ),
    () =>
      dbx
        .select(getTableColumns(schema.absenceRequests))
        .from(schema.absenceRequests)
        .innerJoin(schema.employees, eq(schema.employees.id, schema.absenceRequests.employeeId))
        .where(
          and(
            eq(schema.absenceRequests.organizationId, ctx.organizationId),
            inArray(schema.absenceRequests.employeeId, ids),
            eq(schema.absenceRequests.status, "en_attente"),
            stillUseful(),
          ),
        )
        .orderBy(desc(schema.absenceRequests.createdAt)),
    () => leaveUnit(ctx, establishmentId, dbx),
  ] as const);
  const absences = withVisibleKinds(ctx, allAbsences),
    requests = withVisibleKinds(ctx, allRequests);
  const lines: AbsenceMonthLine[] = [];
  const kinds = new Set<string>();
  for (const e of emps) {
    const mine = absences.filter((a) => a.employeeId === e.id && a.kind !== "repos_hebdo");
    if (!mine.length) continue;
    const byKind: Record<string, number> = {};
    for (const a of mine) {
      byKind[a.kind] = (byKind[a.kind] ?? 0) + (a.part === "journee" ? 2 : 1);
      kinds.add(a.kind);
    }
    lines.push({
      id: e.id,
      name: fullName(e),
      byKind,
      total: Object.values(byKind).reduce((n, v) => n + v, 0),
      cpCounted: cpCounted(
        mine.filter((a) => a.kind === "conge_paye"),
        unit,
      ).toString(),
    });
  }
  const byId = new Map(emps.map((e) => [e.id, fullName(e)]));
  const here = new Set(emps.filter((e) => !e.archivedAt).map((e) => e.id));
  return {
    lines: lines.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "fr")),
    kinds: [...kinds].sort(),
    // Une demande restée sans réponse d'une personne partie n'attend plus rien.
    pending: requests
      .filter((r) => here.has(r.employeeId))
      .map((r) => ({
        id: r.id,
        employeeId: r.employeeId,
        name: byId.get(r.employeeId) ?? "",
        kind: r.kind,
        startDate: r.startDate,
        endDate: r.endDate,
        createdAt: r.createdAt,
      })),
  };
}
