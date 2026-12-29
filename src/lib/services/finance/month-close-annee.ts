/** Fin de mois : jours des extras dans le trimestre et heures au-delà de 35 h depuis le 1er janvier. */

import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { morceaux } from "@/lib/cache/morceaux";
import { groupBy } from "@/lib/cache/memo";
import { and, asc, eq, exists, gte, inArray, isNull, lte, not, or, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext } from "@/lib/auth/permissions";
import { workRegime } from "@/lib/team/heures-legales";
import { addDays, mondayOf } from "@/lib/team/planning";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { convertir, parcourir, rangerLong } from "@/lib/web/souffleur";
import { CAPPED_LEAVES, capsSince, leavesOverCap } from "@/lib/team/leave-caps";

/** Journée d'un salarié dans un établissement : un service non manqué ou un pointage, et ses minutes retenues. */
interface YearDay {
  employeeId: string;
  date: string;
  minutes: number;
}
/** Une ligne par journée. */
const KEPT_YEAR = new LectureGardee<readonly YearDay[]>((v) => v.length);

/**
 * Journées de l'année pour `yearCounters`. Une année de services et de pointages était relue à chaque ouverture de Fin de
 * mois (audit vitesse 360°, C10-018) : elle ne l'est plus que si un service, un pointage ou une absence a changé.
 */
async function yearDays(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB) {
  if (dbx !== defaultDb) return yearDaysUncached(ctx, ids, from, to, dbx);
  // Une ligne par journée : le passé et le mois en cours se gardent à part (vitesse, tour 93).
  return (await Promise.all(morceaux({ from, to }).map((p) => yearDaysKept(ctx, ids, p.from, p.to)))).flat();
}

async function yearDaysKept(ctx: AccessContext, ids: string[], from: string, to: string) {
  const E = schema.employees,
    K = schema.employeeContracts,
    org = ctx.organizationId,
    jours = { from, to };
  return KEPT_YEAR.lire(
    `${org}|${[...ids].sort().join(",")}|${from}|${to}`,
    () =>
      empreinteDe(defaultDb, [
        { suivie: "shifts", org, scopes: ids, jours },
        { suivie: "clock_events", org, scopes: ids, jours },
        // Une absence écarte le service du jour (`expectedShift`).
        { suivie: "planning_absences", org, scopes: ids, jours },
        // Un départ aussi : sortie des effectifs et fin du dernier contrat (C02-179).
        { table: E, where: and(eq(E.organizationId, org), inArray(E.id, ids)) },
        { table: K, where: and(eq(K.organizationId, org), inArray(K.employeeId, ids)) },
      ]),
    () => yearDaysUncached(ctx, ids, from, to, defaultDb),
  );
}

async function yearDaysUncached(
  ctx: AccessContext,
  ids: string[],
  from: string,
  to: string,
  dbx: DB,
): Promise<YearDay[]> {
  const S = schema.shifts;
  const shifts = await dbx
    .select({
      employeeId: S.employeeId,
      establishmentId: S.establishmentId,
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
      breakMinutes: S.breakMinutes,
      actualStart: S.actualStart,
      actualEnd: S.actualEnd,
      actualBreakMinutes: S.actualBreakMinutes,
      validatedAt: S.validatedAt,
      noShow: S.noShow,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.employeeId, ids),
        expectedShift(),
        gte(S.date, from),
        lte(S.date, to),
      ),
    );
  // Pointages des seules journées pas entièrement validées : ils passent avant les heures prévues, comme pour la paie. Un jour
  // pointé sans service prévu compte aussi : un extra appelé au dernier moment n'était pas compté (C02-292).
  const CE = schema.clockEvents;
  const shiftOfDay = (more?: SQL) =>
    dbx
      .select({ one: sql`1` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.employeeId, CE.employeeId),
          eq(S.establishmentId, CE.establishmentId),
          eq(S.date, CE.day),
          more,
        ),
      );
  const events = await dbx
    .select({
      employeeId: CE.employeeId,
      establishmentId: CE.establishmentId,
      day: CE.day,
      kind: CE.kind,
      at: CE.at,
      status: CE.status,
    })
    .from(CE)
    .where(
      and(
        eq(CE.organizationId, ctx.organizationId),
        inArray(CE.employeeId, ids),
        eq(CE.status, "ok"),
        gte(CE.day, from),
        lte(CE.day, to),
        or(exists(shiftOfDay(isNull(S.validatedAt))), not(exists(shiftOfDay()))),
      ),
    )
    .orderBy(asc(CE.at));
  // Une année pour 100 salariés : les autres pages passent pendant le calcul (C10-175).
  const eventsBy = await rangerLong(events, (e) => `${e.employeeId}|${e.day}|${e.establishmentId}`);
  const dayShifts = await rangerLong(
    shifts.filter((x) => x.employeeId && !x.noShow),
    (x) => `${x.employeeId}|${x.date}|${x.establishmentId}`,
  );
  return convertir(new Set([...dayShifts.keys(), ...eventsBy.keys()]), (key) => {
    const [employeeId, date] = key.split("|") as [string, string, string];
    const { minutes } = chooseDayMinutes(dayShifts.get(key) ?? [], eventsBy.get(key) ?? [], { plannedFallback: "any" });
    return { employeeId, date, minutes };
  });
}

/**
 * Audit RH v0.631 : jours travaillés par les extras dans le trimestre civil, et heures au-delà de 35 h par semaine depuis
 * le 1er janvier (salariés à temps plein), tous établissements de l'organisation. Shift validé : heures réelles ; sinon
 * prévues. Semaines du lundi au dimanche, rattachées à l'année de leur lundi.
 */
export async function yearCounters(
  ctx: AccessContext,
  ids: string[],
  staff: { id: string; firstName: string; lastName: string | null; birthName: string | null }[],
  contracts: {
    employeeId: string;
    kind: string;
    weeklyHours: string | null;
    timeMeasure?: string | null;
    startDate: string;
    endDate: string | null;
  }[],
  last: string,
  dbx: DB,
) {
  if (!ids.length) return { extrasDays: [], overtimeYear: [] };
  const year = last.slice(0, 4),
    yearStart = `${year}-01-01`;
  const qStart = `${year}-${String(Math.floor((Number(last.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
  // Clôture de décembre : la semaine du 31 est lue jusqu'au dimanche, sinon ses heures de janvier ne comptent nulle part.
  const to = last === `${year}-12-31` ? addDays(mondayOf(last), 6) : last;
  const days = await yearDays(ctx, ids, yearStart, to, dbx);
  const contractsBy = groupBy(contracts, (c) => c.employeeId);
  const nameOf = new Map(staff.map((e) => [e.id, `${e.firstName} ${e.lastName || e.birthName || ""}`.trim()]));
  const active = (id: string, d: string) =>
    (contractsBy.get(id) ?? []).findLast((c) => c.startDate <= d && (!c.endDate || c.endDate >= d)) ?? null;
  const extraDays = new Map<string, Set<string>>();
  const weekly = new Map<string, Map<string, number>>();
  await parcourir(days, (x) => {
    const c = active(x.employeeId, x.date);
    if (c?.kind === "extra" && x.date >= qStart && x.date <= last) {
      const set = extraDays.get(x.employeeId) ?? new Set<string>();
      set.add(x.date);
      extraDays.set(x.employeeId, set);
    }
    if (!c || c.kind === "extra" || workRegime(c) !== "heures" || !c.weeklyHours || Number(c.weeklyHours) < 35) return;
    const k = mondayOf(x.date);
    if (k < yearStart) return;
    const w = weekly.get(x.employeeId) ?? new Map<string, number>();
    w.set(k, (w.get(k) ?? 0) + x.minutes);
    weekly.set(x.employeeId, w);
  });
  return {
    extrasDays: [...extraDays].map(([id, set]) => ({ id, name: nameOf.get(id) ?? "Salarié", days: set.size })),
    overtimeYear: [...weekly].map(([id, w]) => ({
      id,
      name: nameOf.get(id) ?? "Salarié",
      hours: Math.round([...w.values()].reduce((t, m) => t + Math.max(0, m - 35 * 60), 0) / 6) / 10,
    })),
  };
}

/** Congés familiaux pris au-delà de leur durée légale, pour les salariés qui en ont un dans le mois (C02-242). */
export async function longFamilyLeaves(
  ctx: AccessContext,
  people: readonly { id: string; name: string }[],
  first: string,
  last: string,
  dbx: DB,
): Promise<{ name: string; overs: string[] }[]> {
  if (!people.length) return [];
  const P = schema.planningAbsences;
  const rows = await dbx
    .select({ employeeId: P.employeeId, date: P.date, kind: P.kind, part: P.part })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(
          P.employeeId,
          people.map((x) => x.id),
        ),
        inArray(P.kind, CAPPED_LEAVES),
        gte(P.date, capsSince(last)),
        lte(P.date, last),
      ),
    );
  const by = groupBy(rows, (r) => r.employeeId);
  return people.flatMap(({ id, name }) => {
    const overs = leavesOverCap(by.get(id) ?? [], first, last);
    return overs.length ? [{ name, overs }] : [];
  });
}
