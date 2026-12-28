/** Mes pointages du mois, jour par jour (tour 101) : le salarié relit ses heures et ce que son responsable a changé. */
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { toldOuts, type ToldKind } from "@/lib/services/team/tell-missing-out";
import { myEmployee } from "@/lib/services/team/my-employee";
import {
  buildSessions,
  missesBreakEnd,
  NIGHT_SERVICE_MAX_MS,
  parisHHMM,
  workedMinutes,
  type ClockKind,
} from "@/lib/team/clock";
import { addDays } from "@/lib/team/planning";

export interface MyClockDay {
  day: string;
  establishmentId: string;
  /** Restaurant du pointage, seulement si le mois en compte plusieurs. */
  place: string | null;
  sessions: { start: string; end: string | null; breakMinutes: number }[];
  /** Pauses déduites ; null si un départ manque. */
  minutes: number | null;
  running: boolean;
  /** Ce qui ne se suit pas, en mots (« Départ non pointé »), sans la période en cours. */
  issues: string[];
  /** Pointages saisis, puis retirés, par le responsable. */
  added: number;
  /** Pointés sans réseau, pas encore acceptés : ils ne comptent pas dans les heures. */
  waiting: number;
  removed: number;
  /** Un seul départ manque : le salarié peut dire son heure (tour 125). */
  missingOut: boolean;
  /** Heure de départ déjà dite au responsable, pas encore ajoutée. */
  toldOut: string | null;
  /** Une seule fin de pause manque : le salarié peut dire quand il a repris (tour 135). */
  missingBreakEnd: boolean;
  toldBreakEnd: string | null;
}

export async function myClockDays(
  ctx: AccessContext,
  ym: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<MyClockDay[]> {
  assertPermission(ctx, "self.view");
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error("Mois au format AAAA-MM");
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  await requireEstablishment(ctx, me.establishmentId, dbx);
  const E = schema.clockEvents;
  const to = addDays(`${addDays(`${ym}-01`, 31).slice(0, 7)}-01`, -1);
  const rows = await dbx
    .select({
      day: E.day,
      kind: E.kind,
      at: E.at,
      status: E.status,
      source: E.source,
      est: E.establishmentId,
      place: schema.establishments.name,
    })
    .from(E)
    .innerJoin(schema.establishments, eq(schema.establishments.id, E.establishmentId))
    .where(
      and(eq(E.organizationId, ctx.organizationId), eq(E.employeeId, me.id), gte(E.day, `${ym}-01`), lte(E.day, to)),
    )
    .orderBy(asc(E.at));
  const several = new Set(rows.map((r) => r.est)).size > 1;
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(`${r.day}|${r.est}`, [...(groups.get(`${r.day}|${r.est}`) ?? []), r]);
  const days = [...groups.values()]
    .map((ev) => {
      const valid = ev.filter((x) => x.status !== "annule");
      const { sessions, issues } = buildSessions(valid.map((x) => ({ kind: x.kind as ClockKind, at: x.at })));
      const last = sessions.at(-1);
      const running = !!last && !last.end && now.getTime() - last.start.getTime() < NIGHT_SERVICE_MAX_MS;
      // Période en cours : un seul départ manque, et c'est normal.
      const open = sessions.filter((x) => !x.end).length;
      return {
        day: ev[0]!.day,
        establishmentId: ev[0]!.est,
        place: several ? ev[0]!.place : null,
        sessions: sessions.map((x) => ({
          start: parisHHMM(x.start),
          end: x.end ? parisHHMM(x.end) : null,
          breakMinutes: x.breakMinutes,
        })),
        minutes: sessions.length ? workedMinutes(sessions) : null,
        running,
        issues: running && open === 1 ? [] : issues,
        added: valid.filter((x) => x.source === "manuel").length,
        waiting: valid.filter((x) => x.status === "a_valider").length,
        removed: ev.length - valid.length,
        missingOut: !running && open === 1,
        toldOut: null as string | null,
        missingBreakEnd: sessions.filter(missesBreakEnd).length === 1,
        toldBreakEnd: null as string | null,
      };
    })
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const told = (kind: ToldKind, missing: (d: MyClockDay) => boolean) =>
    toldOuts(
      ctx.organizationId,
      me.id,
      days.filter(missing).map((d) => d.day),
      kind,
      dbx,
    );
  const [outs, returns] = await Promise.all([
    told("out", (d) => d.missingOut),
    told("break_end", (d) => d.missingBreakEnd),
  ]);
  return days.map((d) => {
    const key = `${d.day}|${d.establishmentId}`;
    return {
      ...d,
      toldOut: (d.missingOut && outs.get(key)) || null,
      toldBreakEnd: (d.missingBreakEnd && returns.get(key)) || null,
    };
  });
}
