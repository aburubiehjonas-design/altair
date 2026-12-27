/**
 * Sous-menu RH (v0.295) : lectures calculées seules depuis les fiches, contrats, planning, demandes et compteurs.
 * Aucune saisie : « À surveiller », congés payés mois par mois, absences du mois. Droit team.view ; les données
 * réservées (titre de séjour, visite médicale) seulement avec team.sensitive.
 */
import { seesAbsenceReason, withVisibleKinds } from "@/lib/team/absence-privacy";
import { and, desc, eq, gte, inArray, isNotNull, lte, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { monthAlreadySent } from "@/lib/services/finance/month-close";
import { payrollToConfirm } from "@/lib/services/team/payroll";
import { mondaysOfMonth } from "@/lib/team/payroll";
import { workPermitPending } from "@/lib/team/work-permits";
import { allFor, isTransaction } from "@/lib/db/concurrency";
import { endAfterAmendments, isActiveOn } from "@/lib/team/hr";
import { addDays, ageOn, mondayOf, workedMinutes } from "@/lib/team/planning";
import { sickReturnsTold } from "@/lib/services/team/sick-return";
import { computeCp, sickReturnOf, type LeaveUnit } from "@/lib/team/leave";
import { splitLeave } from "@/lib/team/leave-split";
import { addWorkingDays } from "@/lib/team/working-days";
import { holidayRights } from "@/lib/services/team/holiday-rights";
import { studentHours } from "@/lib/services/team/student-hours";
import { employeeWorkPermits } from "@/lib/team/work-permits";
import { nextMedicalVisit } from "@/lib/team/medical-visit";
import { returnVisitDue } from "@/lib/team/return-visit";
import {
  SICKNESS_KINDS,
  absenteeismRate,
  cpMonthRow,
  frShort,
  monthEndOf,
  sortWatchItems,
  watchItems,
  type CpMonthRow,
  type WatchEmployee,
  type WatchItem,
} from "@/lib/team/rh";
import { hourBankBalances, hourBankEnabled, hourBankYearEndAlert } from "@/lib/services/team/hour-bank";
import { extendTrial } from "@/lib/team/trial-extension";
import { renewedTrialEnds, trialBreakLetters } from "@/lib/services/team/trial-renewals";
import { requireEstablishment } from "@/lib/services/core/scope";

type Contract = typeof schema.employeeContracts.$inferSelect;
type Employee = typeof schema.employees.$inferSelect;

const fullName = (e: Employee) => `${e.firstName} ${e.lastName || e.birthName}`.trim();

/** Contrat (ou avenant) en vigueur à `day` : le plus récent qui le couvre. */
const currentOf = (own: Contract[], day: string) =>
  own.filter((c) => isActiveOn(c, day)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0] ?? null;
/**
 * Prochaine embauche des 30 jours sans DPAE. Un salarié encore sous contrat compte aussi s'il part puis revient (CDD fini, puis
 * nouveau contrat après une coupure, C02-077) : avant, l'alerte n'arrivait que le jour de son retour, donc trop tard.
 */
const nextHireWithoutDpae = (own: Contract[], today: string) => {
  const next = own
    .filter(
      (c) =>
        !c.amendsId &&
        c.startDate > today &&
        c.startDate <= addDays(today, 30) &&
        !currentOf(own, addDays(c.startDate, -1)),
    )
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
  return next && !next.dpaeStatus && !["stage", "dirigeant"].includes(next.kind) ? next : null;
};
/** CDD à remettre au salarié dans les 2 jours ouvrables (L1242-13). L'apprentissage a son propre formulaire. */
const HANDED_KINDS: ReadonlySet<string> = new Set(["cdd", "saisonnier", "extra"]);
/** Au-delà d'un mois, le contrat est sans doute rangé ailleurs : ALTAIR ne le redemande plus. */
const HANDED_WATCH_DAYS = 30;
/** Embauches à venir suivies, comme pour la DPAE. */
const HIRE_WATCH_DAYS = 30;

/** Salariés dont le contrat commencé ces 30 jours a été envoyé, signé ou déposé (fichier rangé depuis un mois avant). */
async function handedContracts(ctx: AccessContext, contracts: readonly Contract[], today: string, dbx: DB) {
  const recent = contracts.filter(
    (c) =>
      !c.amendsId &&
      HANDED_KINDS.has(c.kind) &&
      c.startDate <= today &&
      c.startDate >= addDays(today, -HANDED_WATCH_DAYS),
  );
  if (!recent.length) return { recent, handed: new Set<string>() };
  const S = schema.signatureRequests,
    F = schema.employeeFiles;
  const [sent, files] = await allFor(dbx, [
    () =>
      dbx
        .select({ id: S.contractId })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            eq(S.kind, "contrat"),
            inArray(S.status, ["en_attente", "signe"]),
            inArray(
              S.contractId,
              recent.map((c) => c.id),
            ),
          ),
        ),
    () =>
      dbx
        .select({ employeeId: F.employeeId, at: F.createdAt, signedFor: S.contractId })
        .from(F)
        .leftJoin(S, eq(S.fileId, F.id))
        .where(
          and(
            eq(F.organizationId, ctx.organizationId),
            eq(F.category, "contrat"),
            inArray(
              F.employeeId,
              recent.map((c) => c.employeeId),
            ),
          ),
        ),
  ] as const);
  const signed = new Set(sent.map((x) => x.id));
  return {
    recent,
    handed: new Set(
      recent
        .filter(
          (c) =>
            signed.has(c.id) ||
            files.some(
              (f) =>
                f.employeeId === c.employeeId &&
                !f.signedFor &&
                f.at.toISOString().slice(0, 10) >= addDays(c.startDate, -HIRE_WATCH_DAYS),
            ),
        )
        .map((c) => c.id),
    ),
  };
}

/** Contrat d'origine (racine des avenants). */
function rootOf(own: Contract[], c: Contract) {
  let cur = c;
  for (let i = 0; i < 50 && cur.amendsId; i++) {
    const p = own.find((x) => x.id === cur.amendsId);
    if (!p) break;
    cur = p;
  }
  return cur;
}

/**
 * Équipe de l'établissement. `during` : ajoute les salariés partis depuis, s'ils étaient sous contrat pendant cette période :
 * leurs absences et leurs congés d'un mois passé disparaissaient de RH alors que la paie du mois les garde (C02-188).
 */
async function baseData(ctx: AccessContext, establishmentId: string, dbx: DB, during?: { from: string; to: string }) {
  const all = (
    await dbx
      .select()
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.establishmentId, establishmentId),
        ),
      )
  ).filter((e) => during || !e.archivedAt);
  const allIds = all.map((e) => e.id);
  const allContracts = allIds.length
    ? await dbx
        .select()
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.organizationId, ctx.organizationId),
            inArray(schema.employeeContracts.employeeId, allIds),
          ),
        )
    : [];
  const there = new Set(
    during &&
      allContracts
        .filter((c) => c.startDate <= during.to && (!c.endDate || c.endDate >= during.from))
        .map((c) => c.employeeId),
  );
  const emps = all.filter((e) => !e.archivedAt || there.has(e.id));
  const ids = emps.map((e) => e.id);
  const kept = new Set(ids);
  return { emps, ids, contracts: allContracts.filter((c) => kept.has(c.employeeId)) };
}

/** Contrats des salariés archivés qui commencent ou finissent dans la période : une sortie se compte même fiche rangée. */
async function archivedContracts(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB,
): Promise<(typeof schema.employeeContracts.$inferSelect)[]> {
  const C = schema.employeeContracts,
    E = schema.employees;
  const touched = dbx
    .select({ id: C.employeeId })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        or(and(gte(C.startDate, from), lte(C.startDate, to)), and(gte(C.endDate, from), lte(C.endDate, to))),
      ),
    );
  const rows = await dbx
    .select({ c: C })
    .from(C)
    .innerJoin(E, eq(E.id, C.employeeId))
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        isNotNull(E.archivedAt),
        inArray(C.employeeId, touched),
      ),
    );
  return rows.map((r) => r.c);
}

/** Entrées et sorties d'un salarié entre deux dates, d'après ses contrats. */
function movesOf(own: readonly (typeof schema.employeeContracts.$inferSelect)[], from: string, to: string) {
  const entries = own.filter((c) => !c.amendsId && c.startDate >= from && c.startDate <= to).length;
  const lastEnd = own
    .map((c) => c.endDate)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  const left = !!lastEnd && lastEnd >= from && lastEnd <= to && !own.some((c) => !c.endDate || c.endDate > lastEnd);
  return { entries, exits: left ? 1 : 0 };
}

async function leaveUnit(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<LeaveUnit> {
  const [r] = await dbx
    .select({ u: schema.leaveSettings.cpUnit })
    .from(schema.leaveSettings)
    .where(
      and(
        eq(schema.leaveSettings.organizationId, ctx.organizationId),
        eq(schema.leaveSettings.establishmentId, establishmentId),
      ),
    );
  return (r?.u as LeaveUnit | undefined) ?? "ouvrables";
}

export interface RhKpis {
  inContract: number;
  entries: number;
  exits: number;
  absenteeism: string | null;
  plannedWeekMinutes: number;
}

/** Onglet « À surveiller » : alertes du jour et chiffres clés du mois. */
/** Voir rhWatch : la promesse est attendue plus loin, son échec y remonte. */
const handledByAwaitBelow = () => {};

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
  const [absences, adjustments, reviews, pendingSigs, weekShifts, unit, bankOn] = ids.length
    ? await allFor(dbx, [
        () =>
          dbx
            .select({
              employeeId: schema.planningAbsences.employeeId,
              date: schema.planningAbsences.date,
              kind: schema.planningAbsences.kind,
              part: schema.planningAbsences.part,
            })
            .from(schema.planningAbsences)
            .where(
              and(
                eq(schema.planningAbsences.organizationId, ctx.organizationId),
                inArray(schema.planningAbsences.employeeId, ids),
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
        () =>
          dbx
            .select({ employeeId: schema.employeeReviews.employeeId, doneOn: schema.employeeReviews.doneOn })
            .from(schema.employeeReviews)
            .where(
              and(
                eq(schema.employeeReviews.organizationId, ctx.organizationId),
                inArray(schema.employeeReviews.employeeId, ids),
                eq(schema.employeeReviews.kind, "professionnel"),
                eq(schema.employeeReviews.status, "realise"),
              ),
            ),
        () =>
          dbx
            .select({ employeeId: schema.signatureRequests.employeeId })
            .from(schema.signatureRequests)
            .where(
              and(
                eq(schema.signatureRequests.organizationId, ctx.organizationId),
                inArray(schema.signatureRequests.employeeId, ids),
                eq(schema.signatureRequests.status, "en_attente"),
              ),
            ),
        () =>
          dbx
            .select()
            .from(schema.shifts)
            .where(
              and(
                eq(schema.shifts.organizationId, ctx.organizationId),
                inArray(schema.shifts.employeeId, ids),
                expectedShift(),
                gte(schema.shifts.date, monday),
                lte(schema.shifts.date, addDays(monday, 6)),
              ),
            ),
        () => leaveUnit(ctx, establishmentId, dbx),
        () => hourBankEnabled(ctx, establishmentId, dbx),
      ] as const)
    : [[], [], [], [], [], "ouvrables" as LeaveUnit, false];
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
  const list: WatchEmployee[] = [];
  let entries = 0,
    exits = 0,
    contractDays = 0,
    absentHalf = 0;
  for (const id of new Set(gone.map((c) => c.employeeId))) {
    const moves = movesOf(
      gone.filter((c) => c.employeeId === id),
      monthStart,
      monthEnd,
    );
    entries += moves.entries;
    exits += moves.exits;
  }
  for (const e of emps) {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const cur = currentOf(own, today);
    const moves = movesOf(own, monthStart, monthEnd);
    entries += moves.entries;
    exits += moves.exits;
    // Absentéisme : jours sous contrat du 1er du mois à aujourd'hui, demi-journées d'arrêt (maladie, AT, trajet, maladie pro).
    for (let d = monthStart; d <= today; d = addDays(d, 1)) if (own.some((c) => isActiveOn(c, d))) contractDays++;
    absentHalf += absences
      .filter((a) => a.employeeId === e.id && a.date >= monthStart && a.date <= today && SICKNESS_KINDS.has(a.kind))
      .reduce((n, a) => n + (a.part === "journee" ? 2 : 1), 0);
    if (!cur) continue;
    const root = rootOf(own, cur);
    const ownAbs = absences
      .filter((a) => a.employeeId === e.id)
      .map((a) => ({ date: a.date, kind: a.kind, part: a.part }));
    const adj = adjustments
      .filter((a) => a.employeeId === e.id)
      .map((a) => ({ id: a.id, date: a.effectiveDate, counter: a.counter, amount: a.amount, reason: a.reason }));
    const cp = computeCp({
      contracts: own.map((c) => ({
        kind: c.kind,
        startDate: c.startDate,
        endDate: c.endDate,
        weeklyHours: c.weeklyHours,
      })),
      absences: ownAbs,
      adjustments: adj,
      unit,
      today,
    });
    const b = bank.find((x) => x.id === e.id);
    const back = cp.eligible && told ? sickReturnOf(ownAbs, today) : null;
    // L'embauche déjà faite passe avant la prochaine : c'est elle qui est en retard.
    const undeclared =
      !root.dpaeStatus && !["stage", "dirigeant"].includes(root.kind) && root.startDate >= addDays(today, -90)
        ? root
        : nextHireWithoutDpae(own, today);
    const trialEnd = renewals.get(root.id) ?? root.trialEndDate ?? cur.trialEndDate;
    const trialLonger = trialEnd ? extendTrial(root.startDate, trialEnd, ownAbs) : null;
    const trialLast = trialLonger?.end ?? trialEnd;
    const broken = breaks.get(root.id);
    // Fin réelle, avenants compris : un CDD modifié avant son terme garde son alerte de fin (C02-191).
    const end = endAfterAmendments(own, cur).endDate;
    const followed = !!end && !!currentOf(own, addDays(end, 1));
    list.push({
      id: e.id,
      name: fullName(e),
      position: cur.position || null,
      contract: {
        kind: cur.kind,
        startDate: cur.startDate,
        // Contrat suivant dès le lendemain : rien à renouveler (C02-044).
        endDate: followed ? null : end,
        trialEndDate: trialEnd,
      },
      trialExtended: trialLonger,
      hiredOn: root.startDate,
      dpaeMissing: undeclared !== null,
      dpaeHireDate: undeclared?.startDate ?? null,
      unsignedCdd:
        cdd?.recent.includes(root) && !cdd.handed.has(root.id)
          ? { startedOn: root.startDate, before: addWorkingDays(root.startDate, 2) }
          : null,
      workPermitExpiry: sensitive ? e.workPermitExpiry : null,
      workPermitPending: sensitive && workPermitPending(e.workPermits ?? [], today),
      studentYear: students?.get(e.id) ?? null,
      medicalVisitDate: sensitive ? e.medicalVisitDate : null,
      medicalVisitNextDue: sensitive
        ? (nextMedicalVisit({ last: e.medicalVisitDate, next: e.medicalVisitNextDue, reinforced: e.reinforcedMedical })
            ?.on ?? null)
        : null,
      birthDate: sensitive ? e.birthDate : null,
      returnVisit:
        sensitive && !["stage", "dirigeant"].includes(cur.kind)
          ? returnVisitDue(ownAbs, {
              today,
              since: root.startDate,
              lastVisit: e.medicalVisitDate,
              nextVisit: e.medicalVisitNextDue,
            })
          : null,
      lastProfessionalReview:
        reviews
          .filter((r) => r.employeeId === e.id && r.doneOn)
          .map((r) => r.doneOn!)
          .sort()
          .at(-1) ?? null,
      pendingSignatures: pendingSigs.filter((s) => s.employeeId === e.id).length,
      trialBrokenOn: broken && (!end || (trialLast && end > trialLast)) ? broken : null,
      cpPrevBalance: cp.eligible ? cp.balancePrev : null,
      cpToConfirm: cp.eligible && cp.toConfirm,
      splitDays: cp.eligible ? splitLeave({ absences: ownAbs, adjustments: adj, unit, today })?.extra : undefined,
      holidayDueHalves: holidays?.get(e.id)?.previous.dueHalves,
      bankYearEnd: b ? b.projected - (b.reportedOut ?? 0) : null,
      // Information déjà donnée pour ce retour : plus rien à faire.
      sickReturn: back && told?.get(e.id)?.returnOn !== back.returnOn ? back : null,
    });
  }
  // Upcoming contracts (embauche à venir) : DPAE à faire avant le premier jour.
  for (const e of emps) {
    const own = contracts.filter((c) => c.employeeId === e.id);
    if (currentOf(own, today)) continue;
    const undeclared = nextHireWithoutDpae(own, today);
    // Moins de 18 ans au premier jour : la visite médicale passe avant l'embauche (C02-150).
    const first = own
      .filter((c) => !c.amendsId && c.startDate > today && c.kind !== "extra")
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    const minor =
      sensitive &&
      first &&
      e.birthDate &&
      ageOn(e.birthDate, first.startDate) < 18 &&
      !e.medicalVisitDate &&
      !e.medicalVisitNextDue
        ? first
        : null;
    // Titre de séjour d'une embauche des 30 jours : pas reçu, périmé ou à faire vérifier, il se règle avant l'arrivée (C02-228).
    const soon = sensitive && first && first.startDate <= addDays(today, HIRE_WATCH_DAYS) ? first : null;
    const awaited = !!soon && workPermitPending(e.workPermits ?? [], soon.startDate);
    const expiry = soon && e.workPermitExpiry && e.workPermitExpiry <= addDays(today, 60) ? e.workPermitExpiry : null;
    const permit = soon && e.workPermitType && !awaited && !(expiry && expiry < soon.startDate) ? soon : null;
    const next = undeclared ?? minor ?? (awaited || expiry || permit ? soon : null);
    if (next)
      list.push({
        id: e.id,
        name: fullName(e),
        position: next.position || null,
        contract: null,
        hiredOn: null,
        dpaeMissing: undeclared !== null,
        dpaeHireDate: undeclared?.startDate ?? null,
        minorStartsOn: minor?.startDate ?? null,
        workPermitExpiry: expiry,
        workPermitPending: awaited,
        permitCheck: permit ? { startsOn: permit.startDate, before: addWorkingDays(permit.startDate, -2) } : null,
        medicalVisitDate: null,
        medicalVisitNextDue: null,
        lastProfessionalReview: null,
        pendingSignatures: 0,
        cpPrevBalance: null,
        bankYearEnd: null,
      });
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
      inContract: list.filter((x) => x.contract).length,
      entries,
      exits,
      absenteeism: absenteeismRate(absentHalf, contractDays),
      plannedWeekMinutes: weekShifts.reduce((n, s) => n + workedMinutes(s), 0),
    },
  };
}

/**
 * Heures à confirmer du mois en cours, et du mois d'avant tant que sa paie se prépare : du 1er au 10 s'il n'est pas parti
 * chez la comptable, et tant que sa dernière semaine n'est pas finie. Le 1er, les journées oubliées du mois à payer
 * disparaissaient de « À faire » (C02-120).
 */
async function hoursToConfirm(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  const month = today.slice(0, 7),
    before = addDays(`${month}-01`, -1).slice(0, 7);
  const withBefore =
    today < mondaysOfMonth(month)[0]! ||
    (Number(today.slice(8, 10)) <= 10 && !(await monthAlreadySent(ctx, establishmentId, before, dbx)));
  const now = await payrollToConfirm(ctx, establishmentId, month, dbx);
  return withBefore ? [...(await payrollToConfirm(ctx, establishmentId, before, dbx)), ...now] : now;
}

async function planningAndHoursItems(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<WatchItem[]> {
  const out: WatchItem[] = [];
  const e = `?e=${establishmentId}`;
  // Semaine et mois lus ensemble (les heures du mois ne sont lues que si l'on peut voir la paie, comme avant).
  const [week, p] = await allFor(dbx, [
    () => getWeek(ctx, establishmentId, today, dbx),
    () => (canReadPayroll(ctx) ? hoursToConfirm(ctx, establishmentId, today, dbx) : Promise.resolve(null)),
  ] as const);
  const danger = week.alerts.filter((a) => a.level === "danger").length;
  if (week.alerts.length)
    out.push({
      key: "planning-alertes",
      severity: danger ? "rouge" : "orange",
      title: "Planning de la semaine",
      detail: `${week.alerts.length} alerte${week.alerts.length > 1 ? "s" : ""} (repos, amplitude, durées…) : à regarder, rien n'est bloqué`,
      href: `/planning${e}&semaine=${mondayOf(today)}`,
      action: "Planning",
    });
  if (!p) return out;
  const unconfirmed = p.filter((r) => r.plannedPast > 0);
  const days = unconfirmed.reduce((t, r) => t + r.plannedPast, 0),
    names = [...new Set(unconfirmed.map((r) => r.name))];
  // Le bouton ouvre la première journée à confirmer : il ouvrait celle du jour, où il n'y a rien à faire.
  const firstDay = unconfirmed.flatMap((r) => r.firstPlannedPast ?? []).sort()[0];
  if (days)
    out.push({
      key: "heures-a-confirmer",
      severity: "orange",
      title: "Heures à confirmer",
      detail: `${days} journée${days > 1 ? "s" : ""} passée${days > 1 ? "s" : ""} sans shift validé ni pointage (${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""})`,
      href: `/pointeuse/emargement${e}${firstDay ? `&d=${firstDay}` : ""}`,
      action: "Émargement",
    });
  const came = p.filter((r) => r.absentClocked?.length);
  if (came.length)
    out.push({
      key: "absent-pointe",
      severity: "orange",
      title: "Marqué absent, mais pointé",
      detail: `${came
        .slice(0, 4)
        .map((r) => `${r.name} (${r.absentClocked!.map(frShort).join(", ")})`)
        .join(", ")}${came.length > 4 ? "…" : ""} : aucune heure comptée pour la paie`,
      href: `/pointeuse/emargement${e}&d=${came.flatMap((r) => r.absentClocked!).sort()[0]}`,
      action: "Émargement",
    });
  const pending = p.reduce((t, r) => t + r.pendingClock, 0);
  if (pending)
    out.push({
      key: "pointages-a-valider",
      severity: "orange",
      title: "Pointages à valider",
      detail: `${pending} pointage${pending > 1 ? "s" : ""} en attente de validation`,
      href: `/pointeuse${e}`,
      action: "Pointeuse",
    });
  return out;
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
    const h = ref.weeklyHours ? `${String(Number(ref.weeklyHours)).replace(".", ",")} h` : "";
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
  const [allAbsences, allRequests] = await allFor(dbx, [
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
        .select()
        .from(schema.absenceRequests)
        .where(
          and(
            eq(schema.absenceRequests.organizationId, ctx.organizationId),
            inArray(schema.absenceRequests.employeeId, ids),
            eq(schema.absenceRequests.status, "en_attente"),
          ),
        )
        .orderBy(desc(schema.absenceRequests.createdAt)),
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
    lines.push({ id: e.id, name: fullName(e), byKind, total: Object.values(byKind).reduce((n, v) => n + v, 0) });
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
