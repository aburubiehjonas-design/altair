/**
 * Suivi de la masse salariale d'un établissement (v0.134, FIN-PAYROLL-005 à 008) : prévu (planning) / réel (validé ou
 * pointé), chargé avec le coefficient versionné, ratio au CA HT importé, projection et jours au-dessus du seuil.
 * Lecture seule : aucune écriture, donc aucun audit. Le calcul est fait par le moteur pur `computePayrollTracking`.
 */
import { withoutLeave } from "@/lib/services/team/payroll-cost-taux";
import { internChargedRate } from "@/lib/team/internships";
import { mealValueFor } from "@/lib/team/meal-value";
import { and, asc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, canSeePayByPerson, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  computePayrollTrackingLong,
  D,
  assertPeriod,
  type ActualRow,
  type ExtraItem,
  type Period,
  type PlannedRow,
} from "@/lib/finance";
import { chooseDayMinutes, type DayClockEvent, type DayShift } from "@/lib/team/day-hours";
import { workRegime } from "@/lib/team/heures-legales";
import { isActiveOn } from "@/lib/team/hr";
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import {
  addDays,
  hourlyRateWithMethod,
  mondayOf,
  publishedForTeam,
  weekDates,
  workedMinutes,
} from "@/lib/team/planning";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { groupBy } from "@/lib/cache/memo";
import { empreinteDe, LectureGardee } from "@/lib/cache/empreinte";
import { convertir, parcourir, souffleur } from "@/lib/web/souffleur";
import { CalculsGardes } from "@/lib/cache/memes-entrees";

export class PayrollTrackingError extends DomainError {}

const MAX_DAYS = 93;

/**
 * Droits : « finance.view » (comme la masse salariale du résultat) ou « team.sensitive » (RH, v0.386). Le détail jour par jour, par semaine et par équipe
 * exige en plus « team.view » : sur un petit effectif, un montant journalier révélerait un salaire individuel (K-109).
 * Le détail par poste et par équipe exige de lire la paie, comme les montants des contrats (C02-131).
 * Les totaux restent visibles avec « finance.view » (choix du porteur, K-109).
 */
export async function getPayrollTracking(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  today: string,
  dbx: DB = defaultDb,
) {
  return trackingKept(await readPeriod(ctx, establishmentId, period, today, dbx), period);
}

/**
 * Le suivi d'une période et celui de ses premiers jours (jusqu'à `until`), avec une seule lecture de la base : les lignes
 * du début de période sont déjà dans celles de la période entière. Mêmes résultats que deux appels à `getPayrollTracking`.
 */
export async function getPayrollTrackingUntil(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  until: string,
  today: string,
  dbx: DB = defaultDb,
) {
  if (until < period.from || until > period.to) throw new PayrollTrackingError("Fin partielle hors de la période.");
  const read = await readPeriod(ctx, establishmentId, period, today, dbx);
  const part = { from: period.from, to: until };
  return {
    whole: await trackingKept(read, period),
    part: await KEPT_TRACKING.lireLong(read, `début|${until}`, () => trackingOf(narrow(read, part), part)),
  };
}

type PeriodRead = Awaited<ReturnType<typeof periodRows>>;

/** Calcul gardé avec les lignes lues : il disparaît avec elles. Résultat partagé entre les pages, donc figé. */
const KEPT_TRACKING = new CalculsGardes<Awaited<ReturnType<typeof trackingOf>>>(8);
const trackingKept = (read: PeriodRead, period: Period) =>
  KEPT_TRACKING.lireLong(read, `${period.from}|${period.to}`, () => trackingOf(read, period));

/** Lignes d'une période, relues dès que l'une d'elles change (vitesse, tour 110). Voir l'empreinte dans `readPeriod`. */
const KEPT_PERIODS = new LectureGardee<PeriodRead>(
  (r) =>
    r.shifts.length +
    r.events.length +
    r.otherShifts.length +
    r.otherEvents.length +
    r.contracts.length +
    r.leaveDays.length +
    (r.sales?.length ?? 0) +
    500, // le suivi calculé, gardé avec ces lignes
);

/** Lignes de la base utiles à une période plus courte qui commence le même jour (semaines entamées complètes). */
function narrow(read: PeriodRead, part: Period): PeriodRead {
  const wTo = addDays(mondayOf(part.to), 6);
  const shifts = read.shifts.filter((x) => x.date <= wTo);
  const events = read.events.filter((e) => e.day <= wTo);
  const bonuses = read.bonuses.filter((x) => x.date <= part.to);
  const ids = new Set([
    ...shifts.map((x) => x.employeeId!),
    ...events.map((e) => e.employeeId),
    ...bonuses.map((x) => x.employeeId),
  ]);
  return {
    ...read,
    shifts,
    events,
    bonuses,
    weeks: read.weeks.filter((x) => x.weekStart <= part.to),
    params: read.params.filter((x) => x.effectiveFrom <= part.to),
    sales: read.sales && read.sales.filter((x) => x.date <= part.to),
    contracts: read.contracts.filter((x) => ids.has(x.employeeId) && x.startDate <= wTo),
    people: read.people.filter((x) => ids.has(x.id)),
    otherShifts: read.otherShifts.filter((x) => ids.has(x.employeeId!) && x.date <= wTo),
    otherEvents: read.otherEvents.filter((e) => ids.has(e.employeeId) && e.day <= wTo),
    leaveDays: read.leaveDays.filter((x) => ids.has(x.employeeId) && x.date <= wTo),
  };
}

/** Seules colonnes utiles au calcul : une période lit des milliers de services et de pointages. */
const shiftColumns = {
  establishmentId: schema.shifts.establishmentId,
  employeeId: schema.shifts.employeeId,
  team: schema.shifts.team,
  date: schema.shifts.date,
  startTime: schema.shifts.startTime,
  endTime: schema.shifts.endTime,
  breakMinutes: schema.shifts.breakMinutes,
  actualStart: schema.shifts.actualStart,
  actualEnd: schema.shifts.actualEnd,
  actualBreakMinutes: schema.shifts.actualBreakMinutes,
  noShow: schema.shifts.noShow,
  validatedAt: schema.shifts.validatedAt,
  meals: schema.shifts.meals,
};
const eventColumns = {
  establishmentId: schema.clockEvents.establishmentId,
  employeeId: schema.clockEvents.employeeId,
  day: schema.clockEvents.day,
  at: schema.clockEvents.at,
  kind: schema.clockEvents.kind,
  status: schema.clockEvents.status,
};

/** Droits vérifiés, puis toutes les lignes de la base dont le suivi d'une période a besoin. */
async function readPeriod(ctx: AccessContext, establishmentId: string, period: Period, today: string, dbx: DB) {
  // v0.386 : RH › Masse salariale ouvre aussi le suivi aux rôles qui voient les salaires (« team.sensitive », rôle RH)
  // sans accès à la Finance. Les ventes restent soumises à « sales.view » (ratios « Donnée manquante » sinon).
  if (!hasPermission(ctx, "team.sensitive")) assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  assertPeriod(period);
  const span = (Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86_400_000 + 1;
  if (span > MAX_DAYS) throw new PayrollTrackingError(`Période trop longue : ${MAX_DAYS} jours au plus.`);
  const rights = {
    canSales: hasPermission(ctx, "sales.view"),
    withDetail: hasPermission(ctx, "team.view"),
    withGroups: canSeePayByPerson(ctx),
  };
  const load = () => periodRows(ctx, establishmentId, period, today, rights, dbx);
  // Dans une transaction, un changement annulé ensuite resterait en mémoire : lecture directe.
  if (dbx !== defaultDb) return load();
  const org = ctx.organizationId,
    // Semaines complètes, et les autres établissements de la société : les services et pointages de toute l'organisation.
    jours = { from: mondayOf(period.from), to: addDays(mondayOf(period.to), 6) },
    { organizations, establishments, employees, employeeContracts } = schema,
    { planningWeeks, payrollParameters, payrollBonuses, monthlyBudgets } = schema;
  return KEPT_PERIODS.lire(
    JSON.stringify([org, establishmentId, period.from, period.to, today, rights]),
    async () => {
      const lignes = await empreinteDe(dbx, [
        { suivie: "shifts", org, jours },
        { suivie: "clock_events", org, jours },
        { suivie: "planning_absences", org, jours },
        ...(rights.canSales
          ? [{ suivie: "sales_entries" as const, org, scopes: [establishmentId], jours: period }]
          : []),
        { table: organizations, where: eq(organizations.id, org) },
        { table: establishments, where: eq(establishments.organizationId, org) },
        { table: employees, where: eq(employees.organizationId, org) },
        { table: employeeContracts, where: eq(employeeContracts.organizationId, org) },
        ...[planningWeeks, payrollParameters, payrollBonuses, monthlyBudgets].map((table) => ({
          table,
          where: and(eq(table.organizationId, org), eq(table.establishmentId, establishmentId)),
        })),
      ]);
      // Une nouvelle heure refait le calcul : l'heure « Calculé le » reste vraie, vieille d'une heure au plus.
      return `${new Date().toISOString().slice(0, 13)}|${lignes}`;
    },
    load,
  );
}

/** Toutes les lignes dont le suivi a besoin. Une table lue ici doit être dans l'empreinte de `readPeriod`. */
async function periodRows(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  today: string,
  { canSales, withDetail, withGroups }: { canSales: boolean; withDetail: boolean; withGroups: boolean },
  dbx: DB,
) {
  const org = ctx.organizationId;
  const s = schema.shifts,
    w = schema.planningWeeks,
    c = schema.clockEvents,
    p = schema.payrollParameters,
    se = schema.salesEntries;
  // Semaines entamées complètes : la position des heures dans la semaine fixe les majorations (FIN-PAYROLL-013).
  const wFrom = mondayOf(period.from),
    wTo = addDays(mondayOf(period.to), 6);

  const b = schema.payrollBonuses;
  const [shifts, weeks, events, params, sales, orgRow, bonuses, thresholds] = await Promise.all([
    dbx
      .select(shiftColumns)
      .from(s)
      .where(
        and(
          eq(s.organizationId, org),
          eq(s.establishmentId, establishmentId),
          isNotNull(s.employeeId),
          expectedShift(),
          gte(s.date, wFrom),
          lte(s.date, wTo),
        ),
      ),
    dbx
      .select({ weekStart: w.weekStart, publishedAt: w.publishedAt, publishedTeams: w.publishedTeams })
      .from(w)
      .where(
        and(
          eq(w.organizationId, org),
          eq(w.establishmentId, establishmentId),
          gte(w.weekStart, mondayOf(period.from)),
          lte(w.weekStart, period.to),
        ),
      ),
    dbx
      .select(eventColumns)
      .from(c)
      .where(
        and(
          eq(c.organizationId, org),
          eq(c.establishmentId, establishmentId),
          gte(c.day, wFrom),
          lte(c.day, wTo),
          inArray(c.status, ["ok", "a_valider"]),
        ),
      )
      .orderBy(asc(c.at)),
    dbx
      .select()
      .from(p)
      .where(and(eq(p.organizationId, org), eq(p.establishmentId, establishmentId), lte(p.effectiveFrom, period.to))),
    canSales
      ? dbx
          .select({ date: se.businessDate, ht: sql<string>`sum(${se.amountHt})` })
          .from(se)
          .where(
            and(
              eq(se.organizationId, org),
              eq(se.establishmentId, establishmentId),
              gte(se.businessDate, period.from),
              lte(se.businessDate, period.to),
            ),
          )
          .groupBy(se.businessDate)
      : Promise.resolve(null),
    dbx
      .select({ isDemo: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, org)),
    dbx
      .select({ employeeId: b.employeeId, date: b.date, label: b.label, amountGross: b.amountGross })
      .from(b)
      .where(
        and(
          eq(b.organizationId, org),
          eq(b.establishmentId, establishmentId),
          gte(b.date, period.from),
          lte(b.date, period.to),
        ),
      ),
    laborAlertThresholds(ctx, [establishmentId], today, dbx),
  ]);
  const ids = [
    ...new Set([
      ...shifts.map((x) => x.employeeId!),
      ...events.map((e) => e.employeeId),
      ...bonuses.map((x) => x.employeeId),
    ]),
  ];
  const [contracts, people] = ids.length
    ? await Promise.all([
        dbx
          .select()
          .from(schema.employeeContracts)
          .where(
            and(
              eq(schema.employeeContracts.organizationId, org),
              inArray(schema.employeeContracts.employeeId, ids),
              lte(schema.employeeContracts.startDate, wTo),
            ),
          )
          .orderBy(asc(schema.employeeContracts.startDate)),
        dbx
          .select({ id: schema.employees.id, team: schema.employees.team })
          .from(schema.employees)
          .where(and(eq(schema.employees.organizationId, org), inArray(schema.employees.id, ids))),
      ])
    : [[], []];

  // C19-074 : heures réelles des mêmes salariés dans les autres établissements de la même société, et congés payés des semaines
  // lues : ils comptent dans le seuil des heures supplémentaires, comme dans Mon argent, Bénéfice et la feuille de paie.
  const est = schema.establishments,
    pa = schema.planningAbsences;
  const sameCompany = dbx
    .select({ id: est.id })
    .from(est)
    .where(
      and(
        eq(est.organizationId, org),
        ne(est.id, establishmentId),
        inArray(est.companyId, dbx.select({ id: est.companyId }).from(est).where(eq(est.id, establishmentId))),
      ),
    );
  const [otherShifts, otherEvents, leaveDays] = ids.length
    ? await Promise.all([
        dbx
          .select(shiftColumns)
          .from(s)
          .where(
            and(
              eq(s.organizationId, org),
              inArray(s.establishmentId, sameCompany),
              inArray(s.employeeId, ids),
              expectedShift(),
              gte(s.date, wFrom),
              lte(s.date, wTo),
            ),
          ),
        dbx
          .select(eventColumns)
          .from(c)
          .where(
            and(
              eq(c.organizationId, org),
              inArray(c.establishmentId, sameCompany),
              inArray(c.employeeId, ids),
              gte(c.day, wFrom),
              lte(c.day, wTo),
              inArray(c.status, ["ok", "a_valider"]),
            ),
          )
          .orderBy(asc(c.at)),
        dbx
          .select({ employeeId: pa.employeeId, date: pa.date, part: pa.part })
          .from(pa)
          .where(
            and(
              eq(pa.organizationId, org),
              inArray(pa.employeeId, ids),
              eq(pa.kind, "conge_paye"),
              gte(pa.date, wFrom),
              lte(pa.date, wTo),
              absenceWhileEmployed(),
            ),
          ),
      ])
    : [[], [], []];
  return {
    establishmentId,
    today,
    canSales,
    withDetail,
    withGroups,
    shifts,
    weeks,
    events,
    params,
    sales,
    orgRow,
    bonuses,
    thresholds,
    contracts,
    people,
    otherShifts,
    otherEvents,
    leaveDays,
  };
}

/**
 * Calcul du suivi à partir des lignes lues : aucune lecture de la base ici. Trois mois d'une grande équipe : les autres pages
 * passent entre deux étapes (C10-175).
 */
async function trackingOf(read: PeriodRead, period: Period) {
  const { establishmentId, today, canSales, withDetail, withGroups, shifts, weeks, events, params, sales, orgRow } =
    read;
  const { bonuses, thresholds, contracts, people, otherShifts, otherEvents, leaveDays } = read;
  const inPeriod = (d: string) => d >= period.from && d <= period.to;
  const away = new Map<string, { employeeId: string; date: string; shifts: DayShift[]; events: DayClockEvent[] }>();
  const awayDay = (site: string, employeeId: string, date: string) => {
    const k = `${site}|${employeeId}|${date}`;
    const v = away.get(k) ?? { employeeId, date, shifts: [], events: [] };
    away.set(k, v);
    return v;
  };
  for (const x of otherShifts) awayDay(x.establishmentId, x.employeeId!, x.date).shifts.push(x);
  for (const e of otherEvents) awayDay(e.establishmentId, e.employeeId, e.day).events.push(e);
  const souffler = souffleur();
  await souffler();
  const elsewhere = [...away.values()].flatMap((v) => {
    const h = chooseDayMinutes(v.shifts, v.events, { plannedFallback: "published", published: false });
    return (h.method === "validated" || h.method === "clock") && h.minutes > 0
      ? [{ employeeId: v.employeeId, date: v.date, minutes: h.minutes }]
      : [];
  });

  const weekOf = new Map(weeks.map((x) => [x.weekStart, x]));
  const teamOf = new Map(people.map((x) => [x.id, x.team]));
  // Un même contrat couvre des dizaines de lignes : son taux horaire n'est calculé qu'une fois.
  type Contract = (typeof contracts)[number];
  const contractsOf = groupBy<Contract>(contracts, (x) => x.employeeId);
  const contractOn = (emp: string, day: string) => contractsOf.get(emp)?.findLast((x) => isActiveOn(x, day)) ?? null;
  const rates = new Map<Contract, string | null>();
  const rateOn = (emp: string, day: string) => {
    const k = contractOn(emp, day);
    if (!k) return null;
    const known = rates.get(k);
    if (known !== undefined) return known;
    const rate = hourlyRateWithMethod(k)?.rate.toFixed() ?? null;
    rates.set(k, rate);
    return rate;
  };
  const internOn = (emp: string, day: string) => internChargedRate(contractOn(emp, day), rateOn(emp, day), day);
  // Durée hebdomadaire du contrat (null : extra ou inconnue → majoré au-delà de 35 h), comme le bandeau du planning.
  const dayWeekly = (emp: string, day: string) => {
    const k = contractOn(emp, day);
    return k && k.kind !== "extra" && k.weeklyHours
      ? new D(k.weeklyHours).times(60).toDecimalPlaces(0).toNumber()
      : null;
  };
  // Avenant en milieu de semaine : même seuil que la paie (C02-182).
  const mixedWeeks = new Map<string, number | null>();
  const weeklyOn = (emp: string, day: string) => {
    const monday = mondayOf(day),
      key = `${emp}|${monday}`;
    if (!mixedWeeks.has(key)) mixedWeeks.set(key, mixedWeekMinutes(weekDates(monday).map((d) => dayWeekly(emp, d))));
    return mixedWeeks.get(key) ?? dayWeekly(emp, day);
  };

  // Prévu : chaque shift planifié (publié ou non), à l'équipe du shift.
  const planned: PlannedRow[] = await convertir(shifts, (x) => ({
    establishmentId,
    employeeId: x.employeeId!,
    team: x.team,
    date: x.date,
    minutes: workedMinutes(x),
    rate: rateOn(x.employeeId!, x.date),
    contractWeeklyMinutes: weeklyOn(x.employeeId!, x.date),
    flatRate: workRegime(contractOn(x.employeeId!, x.date)) !== "heures",
    internCharged: internOn(x.employeeId!, x.date),
    noLeave: withoutLeave(contractOn(x.employeeId!, x.date)),
    startTime: x.startTime,
    published: publishedForTeam(weekOf.get(mondayOf(x.date)), x.team),
    position: contractOn(x.employeeId!, x.date)?.position ?? null,
  }));

  // Réel : par salarié et par jour, heures validées sinon pointées (jamais le planning).
  const groups = new Map<
    string,
    { emp: string; day: string; shifts: (DayShift & { team: string })[]; events: DayClockEvent[] }
  >();
  const g = (emp: string, day: string) => {
    const k = `${emp}|${day}`;
    const v = groups.get(k) ?? { emp, day, shifts: [], events: [] };
    groups.set(k, v);
    return v;
  };
  for (const x of shifts) g(x.employeeId!, x.date).shifts.push(x);
  for (const e of events) g(e.employeeId, e.day).events.push(e);
  const actual: ActualRow[] = [];
  const plannedOf = new Map<DayShift, PlannedRow>(shifts.map((x, i) => [x, planned[i]!]));
  let pendingClock = 0;
  await parcourir(groups.values(), (v) => {
    const chosen = chooseDayMinutes(v.shifts, v.events, { plannedFallback: "published", published: false });
    if (inPeriod(v.day)) pendingClock += chosen.pendingClock;
    // Coupure validée à moitié, sans pointage : le service validé est réel, l'autre reste à confirmer (C02-293).
    const done = v.shifts.filter((x) => x.validatedAt);
    const half = chosen.method === null && done.length > 0;
    if (half) for (const x of v.shifts) plannedOf.get(x)!.confirmed = !!x.validatedAt;
    const h = half ? chooseDayMinutes(done, [], { plannedFallback: "published", published: false }) : chosen;
    if (h.method !== "validated" && h.method !== "clock") return;
    // Équipe : celle du (premier) shift du jour, sinon l'équipe de la fiche (pointage sans shift).
    const team = v.shifts[0]?.team ?? teamOf.get(v.emp) ?? "Sans équipe";
    actual.push({
      establishmentId,
      employeeId: v.emp,
      team,
      date: v.day,
      minutes: h.minutes,
      rate: rateOn(v.emp, v.day),
      method: h.method,
      contractWeeklyMinutes: weeklyOn(v.emp, v.day),
      flatRate: workRegime(contractOn(v.emp, v.day)) !== "heures",
      internCharged: internOn(v.emp, v.day),
      noLeave: withoutLeave(contractOn(v.emp, v.day)),
      position: contractOn(v.emp, v.day)?.position ?? null,
    });
  });

  // Primes saisies et repas validés (avantage en nature, FIN-PAYROLL-014).
  const extras: ExtraItem[] = bonuses.map((x) => ({
    establishmentId,
    employeeId: x.employeeId,
    team: teamOf.get(x.employeeId) ?? "Sans équipe",
    date: x.date,
    kind: "prime",
    gross: new D(x.amountGross).toFixed(2),
    label: x.label,
    noLeave: withoutLeave(contractOn(x.employeeId, x.date)),
    position: contractOn(x.employeeId, x.date)?.position ?? null,
  }));
  // Audit RH 20/12 (lot 4) : au moins 1 minimum garanti par repas (HCR), même si la valeur saisie est ancienne.
  const mealValueOn = (day: string) =>
    mealValueFor(
      day,
      params
        .filter((v) => v.effectiveFrom <= day && v.mealValue !== null)
        .sort((x, y) => (x.effectiveFrom < y.effectiveFrom ? 1 : -1))[0]?.mealValue ?? null,
    );
  let unvaluedMeals = 0;
  for (const x of shifts) {
    if (!x.validatedAt || x.meals <= 0 || x.noShow || x.date < period.from || x.date > period.to) continue;
    const v = mealValueOn(x.date);
    if (v === null) {
      unvaluedMeals += x.meals;
      continue;
    }
    extras.push({
      establishmentId,
      employeeId: x.employeeId!,
      team: x.team,
      date: x.date,
      kind: "repas",
      gross: new D(v).times(x.meals).toFixed(4),
      position: contractOn(x.employeeId!, x.date)?.position ?? null,
    });
  }

  await souffler();
  const tracking = await computePayrollTrackingLong(
    {
      period,
      today,
      planned,
      actual,
      versions: params.map((v) => ({
        establishmentId: v.establishmentId,
        effectiveFrom: v.effectiveFrom,
        employerChargePct: v.employerChargePct,
        sourceNote: v.sourceNote,
      })),
      salesByDay: sales ? new Map(sales.map((x) => [x.date, new D(x.ht).toFixed(2)])) : null,
      threshold: thresholds.get(establishmentId) ?? null,
      pendingClock,
      extras,
      elsewhere,
      leaveDays,
      unvaluedMeals,
      isDemo: orgRow[0]?.isDemo ?? false,
    },
    souffler,
  );
  if (!withDetail)
    return { ...tracking, days: [], weeks: [], teams: [], positions: [], withDetail, withGroups, canSales };
  // Un poste ou une équipe ne compte souvent qu'une personne : son montant serait son salaire (C02-131).
  if (!withGroups) return { ...tracking, teams: [], positions: [], withDetail, withGroups, canSales };
  return { ...tracking, withDetail, withGroups, canSales };
}
