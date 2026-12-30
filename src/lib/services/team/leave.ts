/**
 * Compteurs de congés payés et de repos compensateur (lecture automatique : contrats, planning, demandes acceptées,
 * heures validées ou pointées). Les reprises de solde sont un secours, motivées et journalisées.
 * Direction : team.view (lecture), team.manage (réglages, reprises). Salarié : self.view, sa propre fiche seulement.
 */
import { anneePlausible } from "@/lib/team/date-plausible";
import { HIDDEN_ABSENCE, seesAbsenceReason, withVisibleKinds } from "@/lib/team/absence-privacy";
import { trouveMots } from "@/lib/format/sans-accent";
import { and, asc, eq, gte, inArray, lte, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { LectureParPortee } from "@/lib/cache/empreinte";
import { CalculsGardes, MemesEntrees } from "@/lib/cache/memes-entrees";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { dayMinutesAcross } from "@/lib/team/day-hours";
import { addDays, mondayOf } from "@/lib/team/planning";
import {
  ADJUSTMENT_COUNTERS,
  CP_NOT_ACCRUING,
  computeCp,
  computeRc,
  cpForecast,
  fmtDays,
  payslipBalanceGap,
  periodStartOf,
  sickReturnOf,
  type SickReturn,
  type CpCounters,
  type LeaveAbsence,
  type LeaveAdjustment,
  type LeaveContract,
  type LeaveUnit,
  type RcCounters,
  type RcWeek,
} from "@/lib/team/leave";
import type { ExitBalances } from "@/lib/team/exit-left";
import { splitLeave, type SplitLeave } from "@/lib/team/leave-split";
import { writeAudit } from "@/lib/services/core/audit";
import { garder } from "@/lib/web/saisie-fusion";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { absenceWhileEmployed } from "@/lib/services/team/expected-shifts";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { holidayRights, nightRights } from "@/lib/services/team/holiday-rights";
import { restRules } from "@/lib/services/team/rest-settings";
import { myEmployee } from "@/lib/services/team/my-employee";
import { tellCounterCorrected } from "@/lib/services/team/alertes-salarie";
import { departmentOf } from "@/lib/forecast/calendar";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { parcourir, souffleur } from "@/lib/web/souffleur";

export class LeaveError extends DomainError {}
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const PARIS_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const todayParis = (now = new Date()) => PARIS_DAY.format(now);

export interface LeaveSettings {
  cpUnit: LeaveUnit;
  overtimeAsRest: boolean;
}
export const DEFAULT_LEAVE_SETTINGS: LeaveSettings = { cpUnit: "ouvrables", overtimeAsRest: false };

export type ContractFilter = "en_cours" | "sortis" | "tous";
export interface LeaveRow {
  employee: {
    id: string;
    name: string;
    team: string;
    establishmentId: string;
    establishment: string;
    archived: boolean;
  };
  contractKind: string | null;
  current: boolean;
  cp: CpCounters;
  rc: RcCounters;
  settings: LeaveSettings;
  /** Reprise après un arrêt maladie ou accident depuis un mois au plus : information due au salarié (RH-11). */
  sickReturn: SickReturn | null;
  /** Jours de fractionnement à vérifier (C02-225) : signalés, jamais ajoutés au solde. */
  splitLeave: SplitLeave | null;
  /** Solde de congés prévu au début des mois à venir, pour juger une demande faite longtemps avant (tour 238). */
  forecast: ReturnType<typeof cpForecast>;
}

async function settingsFor(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const rows = establishmentIds.length
    ? await dbx
        .select()
        .from(schema.leaveSettings)
        .where(
          and(
            eq(schema.leaveSettings.organizationId, ctx.organizationId),
            inArray(schema.leaveSettings.establishmentId, establishmentIds),
          ),
        )
    : [];
  const map = new Map<string, LeaveSettings>();
  for (const id of establishmentIds) {
    const r = rows.find((x) => x.establishmentId === id);
    map.set(id, r ? { cpUnit: r.cpUnit as LeaveUnit, overtimeAsRest: r.overtimeAsRest } : DEFAULT_LEAVE_SETTINGS);
  }
  return map;
}

/** Lignes par salarié, puis par jour. Tout l'historique d'une grande équipe : les autres pages passent (C10-175). */
async function groupByDay<T extends { employeeId: string | null }>(rows: readonly T[], dayOf: (r: T) => string) {
  const out = new Map<string, Map<string, T[]>>();
  await parcourir(rows, (r) => {
    if (!r.employeeId) return;
    let days = out.get(r.employeeId);
    if (!days) out.set(r.employeeId, (days = new Map()));
    const day = days.get(dayOf(r));
    if (day) day.push(r);
    else days.set(dayOf(r), [r]);
  });
  return out;
}

/** Jours travaillés gardés par salarié : quatre mille salariés par processus. */
const KEPT_WORKED = new LectureParPortee<readonly (readonly [day: string, minutes: number])[]>(
  ["shifts", "clock_events"],
  4000,
);

/** Une journée validée ne regarde que « validé ou non » (`chooseDayMinutes`) : la date exacte n'est pas relue. */
const VALIDE = new Date(0);

/**
 * Minutes travaillées de chaque jour depuis l'embauche, par salarié. Tout l'historique est nécessaire (C02-040) : il n'est
 * relu que pour un salarié dont un service ou un pointage a changé (audit vitesse 360°, C10-053). Les pointages d'une journée
 * dont tous les services sont validés ne comptent pas (`chooseDayMinutes`) : ils restent dans la base, et les autres arrivent
 * groupés par jour. Avec cinq ans d'historique, la page relisait plus de cent mille pointages (C10-165).
 */
function workedDays(org: string, ids: string[], today: string, dbx: DB) {
  return KEPT_WORKED.lire(dbx, org, today, ids, (some) => lireJoursTravailles(org, some, today, dbx));
}

/** Lecture sans mémoire (exportée pour le test qui la compare aux lignes brutes). */
export async function lireJoursTravailles(org: string, some: string[], today: string, dbx: DB) {
  const s = schema.shifts,
    e = schema.clockEvents;
  const [shifts, clocked] = await Promise.all([
    dbx
      .select({
        employeeId: s.employeeId,
        establishmentId: s.establishmentId,
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
        breakMinutes: s.breakMinutes,
        actualStart: s.actualStart,
        actualEnd: s.actualEnd,
        actualBreakMinutes: s.actualBreakMinutes,
        noShow: s.noShow,
        valide: sql<boolean>`${s.validatedAt} is not null`,
      })
      .from(s)
      .where(and(eq(s.organizationId, org), inArray(s.employeeId, some), lte(s.date, today))),
    dbx.execute<{ employeeId: string; establishmentId: string; day: string; punches: [string, number][] }>(sql`
      with fini as materialized (
        select employee_id, establishment_id, date from ${s}
        where organization_id = ${org} and ${anyUuid(sql`employee_id`, some)} and date <= ${today}::date
        group by 1, 2, 3 having bool_and(validated_at is not null))
      select p.employee_id as "employeeId", p.establishment_id as "establishmentId", to_char(p.day, 'YYYY-MM-DD') as "day",
        json_agg(json_build_array(p.kind, extract(epoch from p.at) * 1000) order by p.at) as "punches"
      from ${e} p
      left join fini f on f.employee_id = p.employee_id and f.establishment_id = p.establishment_id and f.date = p.day
      where p.organization_id = ${org} and ${anyUuid(sql`p.employee_id`, some)} and p.day <= ${today}::date
        and p.status = 'ok' and f.date is null
      group by 1, 2, 3`),
  ]);
  const shiftsOf = await groupByDay(
      shifts.map(({ valide, ...x }) => ({ ...x, validatedAt: valide ? VALIDE : null })),
      (x) => x.date,
    ),
    eventsOf = await groupByDay(
      clocked.rows.flatMap(({ punches, ...x }) =>
        punches.map(([kind, at]) => ({ ...x, kind, at: new Date(at), status: "ok" })),
      ),
      (x) => x.day,
    );
  const out = new Map<string, (readonly [day: string, minutes: number])[]>(),
    souffler = souffleur();
  for (const id of some) {
    await souffler();
    const mine = shiftsOf.get(id),
      ev = eventsOf.get(id);
    const days = [...new Set([...(mine?.keys() ?? []), ...(ev?.keys() ?? [])])].sort().flatMap((day) => {
      const minutes = dayMinutesAcross(mine?.get(day) ?? [], ev?.get(day) ?? [], {
        plannedFallback: "published",
        published: false,
      });
      return minutes > 0 ? [[day, minutes] as const] : [];
    });
    out.set(id, days);
  }
  return out;
}

/**
 * Compteurs refaits seulement quand le salarié a changé (C10-148) : contrats, absences, reprises et heures sont relus à chaque
 * ouverture, et le calcul depuis l'embauche ne repart que si l'un d'eux diffère, ou si le jour a changé.
 */
const SAME_PERSON = new MemesEntrees<LeaveInputs>(8_000_000);
const KEPT_COUNTERS = new CalculsGardes<ReturnType<typeof countersOf>>(1);

interface LeaveInputs {
  today: string;
  settings: LeaveSettings;
  contracts: LeaveContract[];
  absences: LeaveAbsence[];
  adjustments: LeaveAdjustment[];
  weeks: RcWeek[];
}
const countersOf = ({ today, settings, weeks, ...own }: LeaveInputs) => ({
  cp: computeCp({ ...own, unit: settings.cpUnit, today }),
  rc: computeRc({ ...own, weeks, overtimeAsRest: settings.overtimeAsRest, today }),
  sickReturn: sickReturnOf(own.absences, today),
  splitLeave: splitLeave({ ...own, unit: settings.cpUnit, today }),
});

/** Calcule les compteurs d'une liste de salariés (déjà autorisés). */
async function computeFor(
  ctx: AccessContext,
  people: (typeof schema.employees.$inferSelect)[],
  today: string,
  dbx: DB,
  /** Départ prévu, salarié encore dans les effectifs : les absences posées après ce jour ne comptent pas (C02-285). */
  leaving?: string,
  /** Solde des mois à venir : seulement pour les écrans qui parlent d'une demande. */
  prevoir = false,
): Promise<LeaveRow[]> {
  if (!people.length) return [];
  const ids = people.map((p) => p.id);
  const estIds = [...new Set(people.map((p) => p.establishmentId))];
  const org = ctx.organizationId;
  const [contracts, absences, adjustments, ests, settings, rules, transfers] = await Promise.all([
    dbx
      .select()
      .from(schema.employeeContracts)
      .where(and(eq(schema.employeeContracts.organizationId, org), inArray(schema.employeeContracts.employeeId, ids)))
      .orderBy(asc(schema.employeeContracts.startDate)),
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
          eq(schema.planningAbsences.organizationId, org),
          inArray(schema.planningAbsences.employeeId, ids),
          absenceWhileEmployed(),
          leaving ? lte(schema.planningAbsences.date, leaving) : undefined,
        ),
      ),
    dbx
      .select()
      .from(schema.leaveAdjustments)
      .where(and(eq(schema.leaveAdjustments.organizationId, org), inArray(schema.leaveAdjustments.employeeId, ids))),
    dbx
      .select({ id: schema.establishments.id, name: schema.establishments.name })
      .from(schema.establishments)
      .where(and(eq(schema.establishments.organizationId, org), inArray(schema.establishments.id, estIds))),
    settingsFor(ctx, estIds, dbx),
    restRules(org, dbx, today),
    employeeTransfers(org, dbx),
  ]);
  // Heures réelles (shift validé, sinon pointage « ok ») depuis l'embauche, seulement si un établissement convertit les
  // heures supplémentaires en repos : les jours de repos pris étant tous comptés, toutes les heures qui les ont créés le
  // sont aussi (C02-040 : lues sur deux périodes, elles s'effaçaient chaque 1er juin et le solde devenait négatif).
  // Le planning seul ne crédite jamais de repos.
  // Chaque semaine suit le réglage du restaurant où le salarié était, ce mois-là (C02-098).
  const mayCredit = (p: (typeof people)[number]) =>
    [p.establishmentId, ...transfers.filter((t) => t.employeeId === p.id).map((t) => t.from)].some(rules.everRest);
  const worked = await workedDays(
    org,
    people.filter(mayCredit).map((p) => p.id),
    today,
    dbx,
  );

  const out: LeaveRow[] = [],
    souffler = souffleur();
  for (const p of people) {
    await souffler();
    // Repris après ce départ : la nouvelle embauche, qui soldait tout à zéro, reste à part (C02-323).
    const rehired =
      leaving &&
      contracts
        .filter((c) => c.employeeId === p.id && c.startDate > leaving)
        .map((c) => c.startDate)
        .sort()[0];
    const upTo = (day: string) => !rehired || day < rehired;
    const st = settings.get(p.establishmentId) ?? DEFAULT_LEAVE_SETTINGS;
    const own = contracts
      .filter((c) => c.employeeId === p.id && upTo(c.startDate))
      .map((c) => ({
        kind: c.kind,
        startDate: c.startDate,
        endDate: c.endDate,
        weeklyHours: c.weeklyHours,
        timeMeasure: c.timeMeasure,
      }));
    const abs = absences
      .filter((a) => a.employeeId === p.id)
      .map((a) => ({ date: a.date, kind: a.kind, part: a.part }));
    const adj = adjustments
      .filter((a) => a.employeeId === p.id && upTo(a.effectiveDate))
      .map((a) => ({ id: a.id, date: a.effectiveDate, counter: a.counter, amount: a.amount, reason: a.reason }));
    const weeks: RcWeek[] = [];
    if (mayCredit(p)) {
      const byWeek = new Map<string, RcWeek & { workedDates: string[] }>();
      for (const [day, minutes] of worked.get(p.id) ?? []) {
        if (!upTo(day)) continue;
        const monday = mondayOf(day);
        const week = byWeek.get(monday) ?? { monday, workedMin: 0, workedDates: [] };
        week.workedMin += minutes;
        week.workedDates.push(day);
        byWeek.set(monday, week);
      }
      weeks.push(...[...byWeek.values()].filter((w) => rules.creditsRest(homeOn(transfers, p, w.monday), w.monday)));
    }
    const current = !p.archivedAt && own.some((c) => c.startDate <= today && (!c.endDate || c.endDate >= today));
    const last = own.filter((c) => c.startDate <= today).at(-1) ?? own.at(-1) ?? null;
    const inputs = SAME_PERSON.rendre(`${org}|${p.id}|${today}|${leaving ?? ""}`, {
      today,
      settings: st,
      contracts: own,
      absences: abs,
      adjustments: adj,
      weeks,
    });
    out.push({
      employee: {
        id: p.id,
        name: `${p.firstName} ${p.lastName || p.birthName}`.trim(),
        team: p.team,
        establishmentId: p.establishmentId,
        establishment: ests.find((e) => e.id === p.establishmentId)?.name ?? "",
        archived: !!p.archivedAt,
      },
      contractKind: last?.kind ?? null,
      current,
      settings: st,
      ...KEPT_COUNTERS.lire(inputs, "", () => countersOf(inputs)),
      forecast: prevoir ? cpForecast({ contracts: own, absences: abs, adjustments: adj, unit: st.cpUnit, today }) : [],
    });
  }
  return out;
}

/** Tableau des compteurs (comme « Compteurs de congés payés ») pour les établissements accessibles demandés. */
export async function leaveCounters(
  ctx: AccessContext,
  input: { establishmentIds: string[]; filter?: ContractFilter; search?: string; today?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const allowed = input.establishmentIds.filter((id) => isUuid(id) && canAccessEstablishment(ctx, id));
  if (!allowed.length) return [];
  const today = input.today ?? todayParis();
  const people = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.establishmentId, allowed)),
    );
  const q = (input.search ?? "").trim().toLowerCase();
  const found = q
    ? people.filter((p) => trouveMots(`${p.firstName} ${p.lastName} ${p.birthName} ${p.team}`, q))
    : people;
  const rows = await computeFor(ctx, found, today, dbx);
  const filter = input.filter ?? "en_cours";
  return rows
    .filter((r) => filter === "tous" || (filter === "en_cours" ? r.current : !r.current))
    .map((r) => hideSick(ctx, r))
    .sort(
      (a, b) =>
        a.employee.establishment.localeCompare(b.employee.establishment) ||
        a.employee.team.localeCompare(b.employee.team) ||
        a.employee.name.localeCompare(b.employee.name),
    );
}

/**
 * Retour d'arrêt maladie et jours réduits du mois : même règle que le motif d'absence (C13-010). Seul un arrêt réduit un
 * jour en partie (0,20 par jour) : sans ce masque, « Absent » se lisait « malade » (C12-142).
 */
const hideSick = (ctx: AccessContext, row: LeaveRow): LeaveRow => {
  if (seesAbsenceReason(ctx)) return row;
  const periods = row.cp.periods.map((p) => ({
    ...p,
    keptByWeeks: "0.00",
    months: p.months.map((m) => ({ ...m, eligibleDays: null, reducedDays: null })),
  }));
  return { ...row, sickReturn: null, cp: { ...row.cp, periods } };
};

/** Détail d'un salarié : périodes, mois crédités, CP posés, reprises, semaines créditées en repos. */
/** Absences qui bougent un compteur ou l'acquisition, montrées dans le détail des compteurs. */
const COUNTED_LEAVES: ReadonlySet<string> = new Set(["conge_paye", "recuperation", "maladie", ...CP_NOT_ACCRUING]);

export async function leaveDetail(
  ctx: AccessContext,
  employeeId: string,
  opts: { today?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!isUuid(employeeId)) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const today = opts.today ?? todayParis();
  const [row] = await computeFor(ctx, [e], today, dbx);
  const [leaves, adjustments] = await Promise.all([
    dbx
      .select()
      .from(schema.planningAbsences)
      .where(
        and(
          eq(schema.planningAbsences.organizationId, ctx.organizationId),
          eq(schema.planningAbsences.employeeId, e.id),
          // Toutes les absences (C02-245) : un accident ou un congé de maternité manquait sur la fiche du salarié.
          notInArray(schema.planningAbsences.kind, ["repos_hebdo", "indisponibilite"]),
          gte(schema.planningAbsences.date, addDays(periodStartOf(today), -365)),
        ),
      )
      .orderBy(asc(schema.planningAbsences.date)),
    dbx
      .select()
      .from(schema.leaveAdjustments)
      .where(
        and(
          eq(schema.leaveAdjustments.organizationId, ctx.organizationId),
          eq(schema.leaveAdjustments.employeeId, e.id),
        ),
      )
      .orderBy(asc(schema.leaveAdjustments.effectiveDate)),
  ]);
  const C = schema.employeeContracts,
    A = schema.planningAbsences;
  const [contracts, absences] = await Promise.all([
    dbx
      .select()
      .from(C)
      .where(and(eq(C.organizationId, ctx.organizationId), eq(C.employeeId, e.id))),
    dbx
      .select({ employeeId: A.employeeId, date: A.date, kind: A.kind, part: A.part })
      .from(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          eq(A.employeeId, e.id),
          gte(A.date, `${Number(today.slice(0, 4)) - 1}-01-01`),
          absenceWhileEmployed(),
        ),
      ),
  ]);
  const [holidays, night] = await Promise.all([
    holidayRights(ctx, contracts, absences, today, dbx),
    nightRights(ctx, e.id, contracts, absences, today, dbx),
  ]);
  return {
    row: hideSick(ctx, row!),
    today,
    // Motif caché : tout est « compté », sinon la liste désignerait les arrêts maladie par élimination.
    leaves: withVisibleKinds(ctx, leaves).map((a) => ({
      ...a,
      counted: COUNTED_LEAVES.has(a.kind) || (a.kind as string) === HIDDEN_ABSENCE,
    })),
    adjustments,
    holidays: holidays.get(e.id) ?? null,
    night,
  };
}

/** Solde du salarié connecté (espace salarié) : sa fiche seulement. Null si le compte n'est relié à aucune fiche. */
export async function myLeaveBalance(ctx: AccessContext, opts: { today?: string } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const [[row], [est]] = await Promise.all([
    computeFor(ctx, [me], opts.today ?? todayParis(), dbx, undefined, true),
    dbx
      .select({ postalCode: schema.establishments.postalCode })
      .from(schema.establishments)
      .where(
        and(
          eq(schema.establishments.organizationId, ctx.organizationId),
          eq(schema.establishments.id, me.establishmentId),
        ),
      ),
  ]);
  return row
    ? {
        cp: row.cp,
        rc: row.rc,
        settings: row.settings,
        sickReturn: row.sickReturn,
        forecast: row.forecast,
        // Fériés d'Alsace-Moselle, pour le décompte montré avant une demande de congés.
        department: departmentOf(est?.postalCode ?? null),
      }
    : null;
}

/** Décompte des congés (jours ouvrables ou ouvrés) dans le restaurant du salarié connecté. */
export async function myLeaveUnit(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<LeaveUnit> {
  assertPermission(ctx, "self.view");
  return ((await settingsFor(ctx, [establishmentId], dbx)).get(establishmentId) ?? DEFAULT_LEAVE_SETTINGS).cpUnit;
}

/** Soldes de plusieurs salariés (ex. pour afficher le solde à côté des demandes d'absence). */
export async function leaveBalancesFor(ctx: AccessContext, employeeIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const ids = [...new Set(employeeIds.filter(isUuid))];
  if (!ids.length) return new Map<string, LeaveRow>();
  const people = (
    await dbx
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
  ).filter((p) => canAccessEstablishment(ctx, p.establishmentId));
  const rows = await computeFor(ctx, people, todayParis(), dbx, undefined, true);
  return new Map(rows.map((r) => [r.employee.id, r]));
}

/**
 * Compteurs d'un salarié à la date de son départ (C02-232) : ce qui reste se paie avec le solde de tout compte. Le mois du départ
 * est compté en entier par `computeCp`, au prorata des jours sous contrat ; les congés posés après le départ sont écartés.
 */
export async function balancesOnExit(
  ctx: AccessContext,
  exits: readonly { id: string; date: string }[],
  dbx: DB = defaultDb,
): Promise<Map<string, ExitBalances>> {
  assertPermission(ctx, "team.view");
  const out = new Map<string, ExitBalances>();
  if (!exits.length) return out;
  const E = schema.employees,
    C = schema.employeeContracts,
    A = schema.planningAbsences;
  const ids = exits.map((x) => x.id);
  const [people, contracts, absences] = await Promise.all([
    dbx
      .select()
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, ids))),
    dbx
      .select()
      .from(C)
      .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, ids))),
    dbx
      .select({ employeeId: A.employeeId, date: A.date, kind: A.kind, part: A.part })
      .from(A)
      .where(and(eq(A.organizationId, ctx.organizationId), inArray(A.employeeId, ids), absenceWhileEmployed())),
  ]);
  for (const x of exits) {
    const person = people.find((p) => p.id === x.id && canAccessEstablishment(ctx, p.establishmentId));
    if (!person) continue;
    const next = `${addDays(`${x.date.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;
    const mine = <T extends { employeeId: string }>(l: readonly T[]) => l.filter((r) => r.employeeId === x.id);
    const [row] = await computeFor(ctx, [person], next, dbx, x.date);
    const h = (
      await holidayRights(
        ctx,
        mine(contracts),
        mine(absences).filter((a) => a.date <= x.date),
        addDays(x.date, 1),
        dbx,
      )
    ).get(x.id);
    out.set(x.id, {
      cp: row!.cp.eligible ? { days: row!.cp.total, toConfirm: row!.cp.toConfirm } : null,
      restMin: row!.rc.balanceMin,
      holidayHalves: h ? h.previous.dueHalves + h.current.dueHalves : 0,
      holidayUnknown: h ? h.previous.unknown + h.current.unknown : 0,
    });
  }
  return out;
}

/* ── Écritures ────────────────────────────────────────────────────────── */

export async function getLeaveSettings(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<LeaveSettings> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await settingsFor(ctx, [establishmentId], dbx)).get(establishmentId) ?? DEFAULT_LEAVE_SETTINGS;
}

export const leaveSettingsSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  cpUnit: z.enum(["ouvrables", "ouvres"], { message: "Unité invalide" }),
  overtimeAsRest: z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()),
});

export async function saveLeaveSettings(
  ctx: AccessContext,
  input: z.input<typeof leaveSettingsSchema>,
  dbx: DB = defaultDb,
  /** `untouched` : champs non touchés à l'écran, ils gardent la valeur enregistrée entre-temps (C07-057). */
  opts: { today?: string; untouched?: ReadonlySet<string> } = {},
) {
  assertPermission(ctx, "team.manage");
  const saisie = leaveSettingsSchema.parse(input);
  await requireEstablishment(ctx, saisie.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.leaveSettings)
      .where(eq(schema.leaveSettings.establishmentId, saisie.establishmentId))
      .for("update");
    const v = garder(saisie, before, opts.untouched ?? new Set<string>());
    await tx
      .insert(schema.leaveSettings)
      .values({
        establishmentId: v.establishmentId,
        organizationId: ctx.organizationId,
        cpUnit: v.cpUnit,
        overtimeAsRest: v.overtimeAsRest,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.leaveSettings.establishmentId,
        set: { cpUnit: v.cpUnit, overtimeAsRest: v.overtimeAsRest, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "leave.settings",
      entityType: "establishment",
      entityId: v.establishmentId,
      before: before ? { cpUnit: before.cpUnit, overtimeAsRest: before.overtimeAsRest } : null,
      // Mois à partir duquel le réglage du repos vaut (relu par `restRules`).
      after: { cpUnit: v.cpUnit, overtimeAsRest: v.overtimeAsRest, month: (opts.today ?? todayParis()).slice(0, 7) },
    });
  });
}

export const leaveAdjustmentSchema = z.object({
  employeeId: z.string().uuid("Salarié invalide"),
  counter: z.enum(ADJUSTMENT_COUNTERS.map((c) => c.code) as [string, ...string[]], { message: "Compteur invalide" }),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.")
    .superRefine(anneePlausible({ avant: 10, apres: 1 })),
  amount: z
    .string()
    .trim()
    .transform((s) => typedNumber(s, ""))
    .refine((s) => /^-?\d{1,3}(\.\d{1,2})?$/.test(s) && Number(s) !== 0, "Nombre invalide (ex. 12,5 ou -2)"),
  reason: z.string().trim().min(3, "Motif obligatoire (ex. reprise du solde de l'ancien logiciel)").max(300),
});

/** Reprise ou correction d'un compteur (secours) : datée, motivée, journalisée. */
export async function addLeaveAdjustment(
  ctx: AccessContext,
  input: z.input<typeof leaveAdjustmentSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const v = leaveAdjustmentSchema.parse(input);
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      employeeId: e.id,
      counter: v.counter,
      effectiveDate: v.effectiveDate,
      amount: v.amount,
      reason: v.reason,
      createdBy: ctx.userId,
    };
    const suite = { employeeId: e.id, counter: v.counter };
    if (await dejaSaisi(tx, schema.leaveAdjustments, `compteur:${e.id}`, saisie, suite)) return;
    const [row] = await tx.insert(schema.leaveAdjustments).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "leave.adjustment.create",
      entityType: "employee",
      entityId: e.id,
      after: row,
    });
    await tellCounterCorrected(tx, ctx, e.id, "conges");
  });
}

const soldeBulletin = (what: string, negative: boolean) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .refine(
      (v) => (negative ? /^-?\d{1,3}(\.\d{1,2})?$/ : /^\d{1,3}(\.\d{1,2})?$/).test(v),
      `${what} : nombre de jours attendu (ex. 12,5 ou 0)`,
    );
export const payslipBalanceSchema = z.object({
  employeeId: z.string().uuid("Salarié invalide"),
  month: z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/, "Choisissez le mois du bulletin"),
  balancePrev: soldeBulletin("Solde N-1", false),
  balanceCur: soldeBulletin("Solde N", true),
});

/**
 * Reprend les deux soldes de congés écrits sur un bulletin de paie (C02-041) : ALTAIR calcule lui-même l'écart avec ses
 * compteurs à la fin du mois du bulletin et l'enregistre comme reprise. Refaire le même geste n'ajoute rien.
 */
export async function adoptPayslipBalance(
  ctx: AccessContext,
  input: z.input<typeof payslipBalanceSchema>,
  opts: { today?: string } = {},
  dbx: DB = defaultDb,
): Promise<{ changed: boolean }> {
  assertPermission(ctx, "team.manage");
  const v = payslipBalanceSchema.parse(input);
  const today = opts.today ?? todayParis();
  if (v.month >= today.slice(0, 7))
    throw new LeaveError("Choisissez un mois terminé : le bulletin du mois en cours n'est pas encore établi.");
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `compteur:${e.id}`);
    const own = { org: ctx.organizationId, id: e.id };
    const contracts = await tx
      .select()
      .from(schema.employeeContracts)
      .where(
        and(eq(schema.employeeContracts.organizationId, own.org), eq(schema.employeeContracts.employeeId, own.id)),
      );
    const absences = await tx
      .select()
      .from(schema.planningAbsences)
      .where(
        and(
          eq(schema.planningAbsences.organizationId, own.org),
          eq(schema.planningAbsences.employeeId, own.id),
          absenceWhileEmployed(),
        ),
      );
    const adjustments = await tx
      .select()
      .from(schema.leaveAdjustments)
      .where(and(eq(schema.leaveAdjustments.organizationId, own.org), eq(schema.leaveAdjustments.employeeId, own.id)));
    const [st] = await tx
      .select({ u: schema.leaveSettings.cpUnit })
      .from(schema.leaveSettings)
      .where(
        and(
          eq(schema.leaveSettings.organizationId, own.org),
          eq(schema.leaveSettings.establishmentId, e.establishmentId),
        ),
      );
    const gap = payslipBalanceGap({
      contracts,
      absences,
      adjustments: adjustments.map((a) => ({ date: a.effectiveDate, counter: a.counter, amount: a.amount })),
      unit: (st?.u as LeaveUnit | undefined) ?? DEFAULT_LEAVE_SETTINGS.cpUnit,
      today,
      month: v.month,
      balancePrev: v.balancePrev,
      balanceCur: v.balanceCur,
    });
    if (!gap) throw new LeaveError("Aucun contrat ouvrant droit aux congés ne couvre ce mois.");
    const label = `Solde du bulletin de ${v.month.slice(5)}/${v.month.slice(0, 4)}`;
    const lines = [
      { counter: "cp_n1", amount: gap.prev, reason: `${label} : ${fmtDays(v.balancePrev)} en N-1` },
      { counter: "cp_n", amount: gap.cur, reason: `${label} : ${fmtDays(v.balanceCur)} en N` },
    ].filter((l) => l.amount !== "0.00" && l.amount !== "-0.00");
    if (!lines.length) return { changed: false };
    const rows = await tx
      .insert(schema.leaveAdjustments)
      .values(
        lines.map((l) => ({
          organizationId: own.org,
          employeeId: own.id,
          effectiveDate: gap.date,
          createdBy: ctx.userId,
          ...l,
        })),
      )
      .returning();
    await writeAudit(tx, {
      organizationId: own.org,
      userId: ctx.userId,
      action: "leave.adjustment.create",
      entityType: "employee",
      entityId: own.id,
      after: { bulletin: v.month, balancePrev: v.balancePrev, balanceCur: v.balanceCur, rows },
    });
    await tellCounterCorrected(tx, ctx, own.id, "conges");
    return { changed: true };
  });
}

export async function deleteLeaveAdjustment(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new LeaveError("Ligne introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ a: schema.leaveAdjustments, est: schema.employees.establishmentId })
    .from(schema.leaveAdjustments)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.leaveAdjustments.employeeId))
    .where(and(eq(schema.leaveAdjustments.id, id), eq(schema.leaveAdjustments.organizationId, ctx.organizationId)));
  if (!r) throw new LeaveError("Ligne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.est, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.leaveAdjustments).where(eq(schema.leaveAdjustments.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "leave.adjustment.delete",
      entityType: "employee",
      entityId: r.a.employeeId,
      before: r.a,
    });
    await tellCounterCorrected(tx, ctx, r.a.employeeId, "conges");
  });
}
