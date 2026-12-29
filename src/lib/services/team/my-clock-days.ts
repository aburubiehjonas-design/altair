/** Mes pointages du mois, jour par jour (tour 101) : le salarié relit ses heures et ce que son responsable a changé. */
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireOwnEstablishment } from "@/lib/services/core/scope";
import { fitsMissingOut } from "@/lib/services/team/clock-commun";
import { toldOuts, type ToldKind } from "@/lib/services/team/tell-missing-out";
import { missedOutShift } from "@/lib/team/missed-out";
import { realWorkedMinutes } from "@/lib/team/planning";
import { myEmployee } from "@/lib/services/team/my-employee";
import {
  buildSessions,
  missesBreakEnd,
  NIGHT_SERVICE_MAX_MS,
  parisHHMM,
  workedMinutes,
  type ClockKind,
  type ClockSession,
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
  /** Heures retenues par le responsable quand elles ne sont pas celles des pointages (tour 136), sinon null. */
  validated: { minutes: number; breakMinutes: number; hours: string[] } | null;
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
  await requireOwnEstablishment(ctx, me, dbx);
  const E = schema.clockEvents;
  const to = addDays(`${addDays(`${ym}-01`, 31).slice(0, 7)}-01`, -1);
  const S = schema.shifts;
  const [rows, shifts] = await Promise.all([
    dbx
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
      .orderBy(asc(E.at)),
    dbx
      .select()
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.employeeId, me.id),
          gte(S.date, `${ym}-01`),
          lte(S.date, to),
        ),
      )
      .orderBy(asc(S.startTime)),
  ]);
  const several = new Set(rows.map((r) => r.est)).size > 1;
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(`${r.day}|${r.est}`, [...(groups.get(`${r.day}|${r.est}`) ?? []), r]);
  const openDays = new Map<string, ClockSession[]>();
  const days = [...groups.values()]
    .map((ev) => {
      const valid = ev.filter((x) => x.status !== "annule");
      const { sessions, issues } = buildSessions(valid.map((x) => ({ kind: x.kind as ClockKind, at: x.at })));
      openDays.set(`${ev[0]!.day}|${ev[0]!.est}`, sessions);
      const last = sessions.at(-1);
      const planned = shifts.filter((x) => x.date === ev[0]!.day && x.establishmentId === ev[0]!.est);
      // Service fini depuis une heure : le rappel « dites l'heure dans Mes heures » est parti, elle se dit donc ici (tour 177).
      const running =
        !!last &&
        !last.end &&
        now.getTime() - last.start.getTime() < NIGHT_SERVICE_MAX_MS &&
        !missedOutShift(planned, valid.at(-1)!.at, now);
      // Période en cours : un seul départ manque, et c'est normal.
      const open = sessions.filter((x) => !x.end).length;
      const minutes = sessions.length ? workedMinutes(sessions) : null;
      // Coupure validée à moitié : la journée n'est pas encore fixée, rien n'est annoncé.
      const settled = planned.length > 0 && planned.every((x) => x.validatedAt);
      const kept = planned.reduce((n, x) => n + (realWorkedMinutes(x) ?? 0), 0);
      return {
        day: ev[0]!.day,
        establishmentId: ev[0]!.est,
        place: several ? ev[0]!.place : null,
        sessions: sessions.map((x) => ({
          start: parisHHMM(x.start),
          end: x.end ? parisHHMM(x.end) : null,
          breakMinutes: x.breakMinutes,
        })),
        minutes,
        running,
        issues: running && open === 1 ? [] : issues,
        added: valid.filter((x) => x.source === "manuel").length,
        waiting: valid.filter((x) => x.status === "a_valider").length,
        removed: ev.length - valid.length,
        // Heures déjà validées à la main : il n'y a plus rien à demander au salarié.
        // Coupure : le départ du midi se dit aussi pendant le service du soir.
        missingOut: open - (running ? 1 : 0) === 1 && !settled,
        toldOut: null as string | null,
        missingBreakEnd: sessions.filter(missesBreakEnd).length === 1 && !settled,
        toldBreakEnd: null as string | null,
        validated:
          settled && kept !== minutes
            ? {
                minutes: kept,
                breakMinutes: planned.reduce(
                  (n, x) => n + (x.noShow ? 0 : (x.actualBreakMinutes ?? x.breakMinutes)),
                  0,
                ),
                hours: planned
                  .filter((x) => !x.noShow)
                  .map((x) => `${x.actualStart ?? x.startTime} – ${x.actualEnd ?? x.endTime}`),
              }
            : null,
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
    const said = d.missingOut ? outs.get(key) : undefined;
    return {
      ...d,
      toldOut: said && fitsMissingOut(d.day, said, openDays.get(key)!) ? said : null,
      toldBreakEnd: (d.missingBreakEnd && returns.get(key)) || null,
    };
  });
}
