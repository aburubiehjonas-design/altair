import { allFor } from "@/lib/db/concurrency";
import { sql, and, eq, inArray, gte, lte, type SQL } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { isActiveOn } from "@/lib/team/hr";
import { dstWeekendDays, mondayOf, realWorkedMinutes, workedMinutes, addDays, weekDates } from "@/lib/team/planning";
import { type ClockKind, workedMinutes as clockWorkedMinutes, buildSessions } from "@/lib/team/clock";
import { hourBankYearStart, hourBankYear } from "@/lib/services/team/hour-bank";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isoDate, weekDue } from "@/lib/services/team/planning-commun";

/* ───────────── Compteurs de la colonne salarié : cumul d'heures depuis le 1er janvier ───────────── */

type YearDone = { byWeek: Map<string, number>; first: string | null };
/**
 * PERF (audit vitesse 23/12/2026, chantier 10) : additionner un an de shifts et de pointages était plus de la moitié du
 * travail de la base sous la charge, refait à chaque ouverture du planning. Le résultat d'un salarié est gardé en mémoire
 * avec l'empreinte de ses lignes (nombre et somme des `xmin`, le numéro de transaction que PostgreSQL change à chaque
 * ajout ou modification) : une ligne ajoutée, modifiée ou supprimée change l'empreinte, et ce salarié est recalculé. Aucune
 * durée de validité, aucun chiffre ancien affiché.
 */
const YEAR_DONE = new Map<string, { print: string; done: YearDone }>();
const YEAR_DONE_MAX = 3000;

async function yearDone(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB) {
  // Dans une transaction, deux modifications portent le même numéro : calcul direct, sans mémoire.
  if (dbx !== defaultDb) return yearDoneUncached(ctx, ids, from, to, dbx);
  const S = schema.shifts,
    C = schema.clockEvents,
    A = schema.planningAbsences;
  // L'empreinte est lue AVANT les données : un changement entre les deux sera vu à la lecture suivante.
  const print = sql<string>`count(*) || ':' || coalesce(sum(xmin::text::bigint), 0)`;
  const [shiftPrints, clockPrints, absencePrints] = await allFor(dbx, [
    () =>
      dbx
        .select({ id: S.employeeId, print })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            inArray(S.employeeId, ids),
            gte(S.date, from),
            lte(S.date, to),
            // Tous les shifts, même ceux d'un absent : `expectedShift` les écarte d'après les absences et les pointages du
            // même jour, déjà dans l'empreinte, et cette règle coûtait plus que toute la lecture (lot 10).
          ),
        )
        .groupBy(S.employeeId),
    () =>
      dbx
        .select({ id: C.employeeId, print })
        .from(C)
        .where(
          and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, ids), gte(C.day, from), lte(C.day, to)),
        )
        .groupBy(C.employeeId),
    // Une absence posée ou retirée change les services comptés (C02-045).
    () =>
      dbx
        .select({ id: A.employeeId, print })
        .from(A)
        .where(
          and(eq(A.organizationId, ctx.organizationId), inArray(A.employeeId, ids), gte(A.date, from), lte(A.date, to)),
        )
        .groupBy(A.employeeId),
  ]);
  const shiftBy = new Map(shiftPrints.map((r) => [r.id, r.print])),
    clockBy = new Map(clockPrints.map((r) => [r.id, r.print])),
    absenceBy = new Map(absencePrints.map((r) => [r.id, r.print]));
  const out = new Map<string, YearDone>(),
    stale: string[] = [];
  const key = (id: string) => `${ctx.organizationId}|${from}|${id}`;
  const printOf = (id: string) => `${shiftBy.get(id) ?? "-"}|${clockBy.get(id) ?? "-"}|${absenceBy.get(id) ?? "-"}`;
  for (const id of ids) {
    const hit = YEAR_DONE.get(key(id));
    if (hit?.print === printOf(id)) out.set(id, hit.done);
    else stale.push(id);
  }
  if (!stale.length) return out;
  const fresh = await yearDoneUncached(ctx, stale, from, to, dbx);
  if (YEAR_DONE.size + stale.length > YEAR_DONE_MAX) YEAR_DONE.clear();
  for (const id of stale) {
    const done = fresh.get(id) ?? { byWeek: new Map<string, number>(), first: null };
    YEAR_DONE.set(key(id), { print: printOf(id), done });
    out.set(id, done);
  }
  return out;
}

/** Minutes faites par salarié et par lundi du `from` au `to`, et premier jour planifié ou pointé de chacun. */
async function yearDoneUncached(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB) {
  const S = schema.shifts;
  // Jours d'un week-end de changement d'heure : la durée réelle d'un shift validé y suit le temps écoulé (calcul en JS).
  const dst = dstWeekendDays(from, to);
  // Heures murales "HH:MM" en minutes, comme toMinutes ; fin ≤ début = lendemain, comme span/workedMinutes.
  const tm = (c: SQL) => sql`(substr(${c},1,2)::int*60+substr(${c},4,2)::int)`;
  const wall = (a: SQL, b: SQL, brk: SQL) =>
    sql`greatest(0, ${tm(b)} - ${tm(a)} + case when ${tm(b)} <= ${tm(a)} then 1440 else 0 end - ${brk})`;
  const st = sql`start_time`,
    en = sql`end_time`,
    cs = sql`coalesce(actual_start, start_time)`,
    ce = sql`coalesce(actual_end, end_time)`;
  const hhmm = (c: SQL) => sql`${c} ~ '^[0-9]{2}:[0-9]{2}$'`;
  // Lignes calculables en SQL à l'identique : heures bien formées et hors week-end de changement d'heure.
  const regular = sql`(${hhmm(st)} and ${hhmm(en)} and (actual_start is null or ${hhmm(sql`actual_start`)})
    and (actual_end is null or ${hhmm(sql`actual_end`)})${
      dst.length
        ? sql` and date not in (${sql.join(
            dst.map((d) => sql`${d}::date`),
            sql`, `,
          )})`
        : sql``
    })`;
  type Odd = {
    employeeId: string;
    date: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    actualStart: string | null;
    actualEnd: string | null;
    actualBreakMinutes: number | null;
    noShow: boolean;
    validatedAt: Date | null;
  };
  const [shiftRows, clockedDays] = await allFor(dbx, [
    // Une année de shifts lue une fois et additionnée par salarié et par semaine dans la base (~1 000 lignes au lieu de
    // ~14 000 par page) ; les rares lignes à part (changement d'heure, heure mal formée) reviennent telles quelles.
    async () =>
      (
        await dbx.execute(sql`with r as materialized (
          select employee_id, date, start_time, end_time, break_minutes, actual_start, actual_end, actual_break_minutes,
            no_show, validated_at, ${regular} as reg
          from ${S}
          where organization_id = ${ctx.organizationId}
            and employee_id in (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})
            and date >= ${from}::date and date <= ${to}::date and ${expectedShift()})
        select employee_id as "employeeId", to_char(date_trunc('week', date)::date, 'YYYY-MM-DD') as "monday",
          to_char(min(date), 'YYYY-MM-DD') as "first",
          sum(case when validated_at is null then ${wall(st, en, sql`break_minutes`)} when no_show then 0
            else ${wall(cs, ce, sql`coalesce(actual_break_minutes, break_minutes)`)} end)::int as "minutes",
          null::json as "odd"
        from r where reg group by 1, 2
        union all
        select employee_id, null, null, null, json_build_object('employeeId', employee_id, 'date', to_char(date, 'YYYY-MM-DD'),
          'startTime', start_time, 'endTime', end_time, 'breakMinutes', break_minutes, 'actualStart', actual_start,
          'actualEnd', actual_end, 'actualBreakMinutes', actual_break_minutes, 'noShow', no_show,
          'validatedAt', validated_at)
        from r where not reg`)
      ).rows as {
        employeeId: string;
        monday: string | null;
        first: string | null;
        minutes: number | null;
        odd: Odd | null;
      }[],
    // Journées pointées pas entièrement validées (ou sans shift) : pointages et shifts regroupés par jour dans la base, une
    // ligne par journée au lieu d'une par pointage (K-830).
    async () =>
      (
        await dbx.execute(sql`with p as materialized (
          select employee_id, establishment_id, day,
            json_agg(json_build_array(kind, extract(epoch from at) * 1000) order by at) as punches
          from ${schema.clockEvents}
          where organization_id = ${ctx.organizationId} and status = 'ok'
            and employee_id in (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})
            and day >= ${from}::date and day <= ${to}::date
          group by 1, 2, 3), s as materialized (
          select employee_id, establishment_id, date, bool_and(validated_at is not null) as done,
            json_agg(json_build_object('date', to_char(date, 'YYYY-MM-DD'), 'startTime', start_time, 'endTime', end_time,
              'breakMinutes', break_minutes, 'actualStart', actual_start, 'actualEnd', actual_end,
              'actualBreakMinutes', actual_break_minutes, 'noShow', no_show, 'validatedAt', validated_at)) as shifts
          from ${S}
          where organization_id = ${ctx.organizationId}
            and employee_id in (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})
            and date >= ${from}::date and date <= ${to}::date and ${expectedShift()}
          group by 1, 2, 3)
        select p.employee_id as "employeeId", to_char(p.day, 'YYYY-MM-DD') as "day", p.punches as "punches",
          coalesce(s.shifts, '[]'::json) as "shifts"
        from p left join s on s.employee_id = p.employee_id and s.establishment_id = p.establishment_id and s.date = p.day
        where s.done is not true`)
      ).rows as { employeeId: string; day: string; punches: [ClockKind, number][]; shifts: Odd[] }[],
  ]);
  // Minutes faites par salarié et par lundi, et premier jour planifié de chaque salarié.
  const doneBy = new Map<string, Map<string, number>>(),
    firstShift = new Map<string, string>();
  const addDone = (emp: string, m: string, minutes: number, day: string) => {
    let w = doneBy.get(emp);
    if (!w) doneBy.set(emp, (w = new Map()));
    w.set(m, (w.get(m) ?? 0) + minutes);
    const f = firstShift.get(emp);
    if (!f || day < f) firstShift.set(emp, day);
  };
  for (const r of shiftRows) {
    if (!r.odd) {
      if (r.employeeId && r.monday && r.first) addDone(r.employeeId, r.monday, Number(r.minutes ?? 0), r.first);
      continue;
    }
    const s = { ...r.odd, validatedAt: r.odd.validatedAt ? new Date(r.odd.validatedAt) : null };
    addDone(s.employeeId, mondayOf(s.date), s.validatedAt ? (realWorkedMinutes(s) ?? 0) : workedMinutes(s), s.date);
  }
  // Les heures pointées remplacent celles comptées ci-dessus pour la journée (même choix que `chooseDayMinutes`).
  for (const d of clockedDays) {
    const clocked = clockWorkedMinutes(
      buildSessions(d.punches.map(([kind, at]) => ({ kind, at: new Date(at) }))).sessions,
    );
    if (!clocked) continue;
    const counted = d.shifts.reduce((n, x) => {
      const s = { ...x, validatedAt: x.validatedAt ? new Date(x.validatedAt) : null };
      return n + (s.validatedAt ? (realWorkedMinutes(s) ?? 0) : workedMinutes(s));
    }, 0);
    addDone(d.employeeId, mondayOf(d.day), clocked - counted, d.day);
  }
  const out = new Map<string, YearDone>();
  for (const id of ids)
    out.set(id, { byWeek: doneBy.get(id) ?? new Map<string, number>(), first: firstShift.get(id) ?? null });
  return out;
}

/**
 * Écart cumulé (heures faites − heures du contrat) par salarié, du 1er janvier (ou du début du contrat) jusqu'à la fin
 * de la semaine affichée. Même règle que la paie : heures validées, sinon pointées, sinon planifiées. Contrat sans durée
 * hebdomadaire : null.
 * Indicateur de gestion : ni la paie, ni un décompte d'heures supplémentaires.
 */

export async function cumulativeBalances(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6);
  // Semaines entières de l'année de leur lundi, comme la bande d'heures et la paie : la semaine du Nouvel An n'est pas coupée.
  const yearStart = hourBankYearStart(hourBankYear(monday)),
    yearEnd = addDays(hourBankYearStart(hourBankYear(monday) + 1), -1);
  const emps = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
      ),
    );
  const ids = emps.map((e) => e.id);
  const out = new Map<string, { minutes: number; since: string } | null>();
  if (!ids.length) return out;
  // L'année entière (semaines à venir comprises) : changer de semaine relit la même mémoire ; la boucle s'arrête au lundi affiché.
  const [contracts, doneOf, absences] = await allFor(dbx, [
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () => yearDone(ctx, ids, yearStart, yearEnd, dbx),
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
            gte(schema.planningAbsences.date, yearStart),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
  ]);
  const absencesBy = new Map<string, Map<string, typeof absences>>();
  for (const a of absences) {
    if (!a.employeeId) continue;
    let days = absencesBy.get(a.employeeId);
    if (!days) absencesBy.set(a.employeeId, (days = new Map()));
    const day = days.get(a.date);
    if (day) day.push(a);
    else days.set(a.date, [a]);
  }
  for (const id of ids) {
    const own = contracts.filter((c) => c.employeeId === id);
    const done = doneOf.get(id),
      myDone = done?.byWeek ?? new Map<string, number>(),
      myAbs = absencesBy.get(id) ?? new Map<string, typeof absences>();
    let total = 0,
      since: string | null = null,
      unknown = false;
    // Le compteur démarre à la première semaine planifiée dans ALTAIR (shift ou absence) : avant, les heures ne sont pas connues.
    const first = [...(done?.first ? [done.first] : []), ...myAbs.keys()].sort()[0];
    if (!first) {
      out.set(id, null);
      continue;
    }
    // Semaine par semaine, chaque jour avec son contrat (avenant en milieu de semaine : C02-027).
    for (let m = mondayOf(first); m <= monday; m = addDays(m, 7)) {
      const days = weekDates(m).filter((d) => d >= yearStart && d <= sunday);
      const due = weekDue(
        days,
        (d) => own.find((c) => isActiveOn(c, d)),
        days.flatMap((d) => myAbs.get(d) ?? []),
      );
      if (due === "inconnu") {
        unknown = true;
        break;
      }
      if (due === null) continue;
      since ??= days.find((d) => own.some((c) => isActiveOn(c, d))) ?? null;
      total += (myDone.get(m) ?? 0) - due;
    }
    out.set(id, unknown || !since ? null : { minutes: total, since });
  }
  return out;
}
