import { ordreNom } from "@/lib/db/contient";
import { trouveMots } from "@/lib/format/sans-accent";
import { changedDays, keptAbsences, weekLines } from "@/lib/team/planning-notices";
import { and, eq, gte, lte, ne, or, inArray, isNotNull, asc, desc, sql, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { isActiveOn } from "@/lib/team/hr";
import { mondayOf, addDays, weekDates, workedMinutes, realWorkedMinutes, shiftInstants } from "@/lib/team/planning";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { publicHolidayOn, departmentOf } from "@/lib/forecast/calendar";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { weeksTold } from "@/lib/services/team/my-employee";
import { requireMe, isoDate, COLLEAGUE_ABSENT, todayParis } from "@/lib/services/team/employee-commun";

/* ── Planning publié ───────────────────────────────────────────────────── */

/**
 * Planning publié de l'établissement du salarié pour la semaine de `anyDate` : tous les shifts et absences, noms et équipes,
 * sans taux ni coût. Rien n'est montré tant que la semaine n'est pas publiée.
 */
export const publishedWeek = (ctx: AccessContext, anyDate: string, dbx: DB = defaultDb) =>
  readWeek(ctx, anyDate, dbx, false);

/** `mineOnly` : ses propres services et absences. « Mon planning » relisait ceux de toute l'équipe à chaque ouverture (C10-179). */
async function readWeek(ctx: AccessContext, anyDate: string, dbx: DB, mineOnly: boolean) {
  const me = await requireMe(ctx, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6),
    days = weekDates(monday);
  const [week] = await dbx
    .select(sansFichiers(schema.planningWeeks))
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        eq(schema.planningWeeks.establishmentId, me.establishmentId),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  // Publication par équipe : seules les équipes publiées sont visibles ; la sienne non publiée = rien à voir encore.
  const teams = week?.publishedAt ? (week.publishedTeams ?? null) : null;
  // Changé d'équipe depuis (avenant) : la semaine déjà reçue reste la sienne (tour 157).
  const visible =
    !!week?.publishedAt &&
    (!teams || teams.includes(me.team) || (await weeksTold(me, monday, monday, dbx)).has(me.establishmentId, monday));
  const base = {
    me,
    monday,
    days,
    published: visible,
    changedAt: week?.changedAt ?? null,
    publishedAt: visible ? week!.publishedAt : null,
    notes: {} as Record<string, string>,
  };
  if (!visible) return { ...base, people: [], unassigned: [] };
  const noteRows = await dbx
    .select()
    .from(schema.planningDayNotes)
    .where(
      and(
        eq(schema.planningDayNotes.organizationId, ctx.organizationId),
        eq(schema.planningDayNotes.establishmentId, me.establishmentId),
        gte(schema.planningDayNotes.date, monday),
        lte(schema.planningDayNotes.date, sunday),
      ),
    );
  base.notes = Object.fromEntries(noteRows.map((n) => [n.date, n.text]));
  const inTeams = (t: string) => !teams || teams.includes(t);
  const [emps, shiftRows] = await Promise.all([
    dbx
      .select({
        id: schema.employees.id,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
        team: schema.employees.team,
        userId: schema.employees.userId,
        establishmentId: schema.employees.establishmentId,
      })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          // Un collègue prêté par un autre restaurant travaille ici cette semaine : il est au planning de l'équipe.
          mineOnly
            ? eq(schema.employees.id, me.id)
            : or(
                eq(schema.employees.establishmentId, me.establishmentId),
                inArray(
                  schema.employees.id,
                  dbx
                    .select({ id: schema.shifts.employeeId })
                    .from(schema.shifts)
                    .where(
                      and(
                        eq(schema.shifts.organizationId, ctx.organizationId),
                        eq(schema.shifts.establishmentId, me.establishmentId),
                        isNotNull(schema.shifts.employeeId),
                        gte(schema.shifts.date, monday),
                        lte(schema.shifts.date, sunday),
                      ),
                    ),
                ),
              ),
        ),
      )
      .orderBy(asc(schema.employees.team), asc(ordreNom(schema.employees.firstName))),
    dbx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, me.establishmentId),
          mineOnly ? eq(schema.shifts.employeeId, me.id) : undefined,
          // Un congé accepté : le service resté au planning du responsable n'est plus à faire (C02-050).
          expectedShift(),
          gte(schema.shifts.date, monday),
          lte(schema.shifts.date, sunday),
        ),
      )
      .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
  ]);
  // Absences d'un collègue prêté : elles relèvent du planning de son restaurant, peut-être pas encore publié.
  const ids = emps.filter((e) => e.establishmentId === me.establishmentId).map((e) => e.id);
  const absences = ids.length
    ? await dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        )
    : [];
  const people = emps
    .map((e) => {
      const shifts = shiftRows
        .filter((s) => s.employeeId === e.id)
        .map((s) => ({
          id: s.id,
          date: s.date,
          startTime: s.startTime.slice(0, 5),
          endTime: s.endTime.slice(0, 5),
          breakMinutes: s.breakMinutes,
          team: s.team,
          tag: s.tag,
          minutes: workedMinutes(s),
          // Mot du responsable, « pas venu », heures réelles (pointées, validées) : seulement pour soi. Les collègues ne voient
          // que le planning publié, et le reste ne sort même pas du service (tour 222).
          note: e.id === me.id ? s.note : null,
          validated: e.id === me.id && !!s.validatedAt,
          noShow: e.id === me.id && s.noShow,
          actualStart: e.id === me.id ? (s.actualStart?.slice(0, 5) ?? null) : null,
          actualEnd: e.id === me.id ? (s.actualEnd?.slice(0, 5) ?? null) : null,
          realMinutes: e.id === me.id && s.validatedAt ? realWorkedMinutes(s) : null,
        }));
      return {
        id: e.id,
        name: `${e.firstName} ${e.lastName}`.trim(),
        firstName: e.firstName,
        team: e.team,
        isMe: e.id === me.id,
        shifts,
        absences: absences
          .filter((a) => a.employeeId === e.id)
          .map((a) => ({
            date: a.date,
            // Le motif d'absence d'un collègue (maladie, accident, mise à pied…) ne regarde que lui et la direction :
            // l'équipe voit seulement « Absent ». Le repos hebdomadaire reste écrit, comme sur tout planning affiché.
            kind: e.id === me.id || a.kind === "repos_hebdo" ? a.kind : COLLEAGUE_ABSENT,
            part: a.part,
          })),
        minutes: shifts.reduce((n, s) => n + s.minutes, 0),
      };
    })
    .filter((p) => (p.shifts.length || p.absences.length) && (p.isMe || inTeams(p.team)));
  const unassigned = shiftRows
    .filter((s) => !s.employeeId && inTeams(s.team))
    .map((s) => ({
      id: s.id,
      date: s.date,
      startTime: s.startTime.slice(0, 5),
      endTime: s.endTime.slice(0, 5),
      team: s.team,
      tag: s.tag,
    }));
  return { ...base, people, unassigned };
}

/** Ses shifts de la semaine dans les autres établissements (prêt), seulement là où la semaine est publiée pour son équipe. */
async function myAwayShifts(ctx: AccessContext, me: { id: string; establishmentId: string }, monday: string, dbx: DB) {
  const rows = await dbx
    .select({ s: schema.shifts, place: schema.establishments.name })
    .from(schema.shifts)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.employeeId, me.id),
        sql`${schema.shifts.establishmentId} <> ${me.establishmentId}`,
        expectedShift(),
        gte(schema.shifts.date, monday),
        lte(schema.shifts.date, addDays(monday, 6)),
      ),
    );
  if (!rows.length) return [];
  const weeks = await dbx
    .select(sansFichiers(schema.planningWeeks))
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        inArray(schema.planningWeeks.establishmentId, [...new Set(rows.map((r) => r.s.establishmentId))]),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  const open = (estId: string, team: string) => {
    const w = weeks.find((x) => x.establishmentId === estId);
    return !!w?.publishedAt && (!w.publishedTeams || w.publishedTeams.includes(team));
  };
  return rows
    .filter((r) => open(r.s.establishmentId, r.s.team))
    .map(({ s, place }) => ({
      id: s.id,
      date: s.date,
      startTime: s.startTime.slice(0, 5),
      endTime: s.endTime.slice(0, 5),
      breakMinutes: s.breakMinutes,
      team: s.team,
      tag: s.tag,
      note: s.note,
      minutes: workedMinutes(s),
      validated: !!s.validatedAt,
      noShow: s.noShow,
      actualStart: s.actualStart?.slice(0, 5) ?? null,
      actualEnd: s.actualEnd?.slice(0, 5) ?? null,
      realMinutes: s.validatedAt ? realWorkedMinutes(s) : null,
      place: place as string | null,
      establishmentId: s.establishmentId,
    }));
}

/**
 * Semaine d'avant une mutation : chaque jour suit la publication du restaurant où il travaillait ce jour-là, même si le
 * restaurant actuel a publié cette semaine pour sa propre équipe. Ses absences y restent visibles (C02-097).
 * `complete` : tous les jours de la semaine relèvent d'un restaurant qui l'a publiée.
 */
async function myWeekBeforeTransfer(
  ctx: AccessContext,
  me: { id: string; organizationId: string; establishmentId: string; team: string },
  monday: string,
  homes: ReadonlyMap<string, string>,
  dbx: DB,
) {
  const W = schema.planningWeeks;
  const weeks = await dbx
    .select({ est: W.establishmentId, publishedAt: W.publishedAt, teams: W.publishedTeams })
    .from(W)
    .where(
      and(
        eq(W.organizationId, ctx.organizationId),
        inArray(W.establishmentId, [...new Set(homes.values())]),
        eq(W.weekStart, monday),
      ),
    );
  const told = await weeksTold(me, monday, monday, dbx);
  const open = new Set(
    weeks
      .filter((x) => x.publishedAt && (!x.teams || x.teams.includes(me.team) || told.has(x.est, monday)))
      .map((x) => x.est),
  );
  const days = [...homes].filter(([, est]) => open.has(est)).map(([d]) => d);
  if (!days.length) return null;
  const P = schema.planningAbsences;
  const absences = await dbx
    .select({ date: P.date, kind: P.kind, part: P.part })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.employeeId, me.id), inArray(P.date, days)))
    .orderBy(asc(P.date));
  return { absences, complete: days.length === homes.size };
}

/** Jours fériés de la semaine dans le restaurant du salarié (Vendredi saint et 26 décembre en Alsace-Moselle seulement). */
async function weekHolidays(establishmentId: string, days: string[], dbx: DB): Promise<Record<string, string>> {
  // Le code postal n'est lu que si la semaine peut contenir un jour férié (Alsace-Moselle : la liste la plus large).
  if (!days.some((d) => publicHolidayOn(d, "67"))) return {};
  const [est] = await dbx
    .select({ postalCode: schema.establishments.postalCode })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const department = departmentOf(est?.postalCode);
  return Object.fromEntries(
    days.flatMap((d) => {
      const label = publicHolidayOn(d, department);
      return label ? [[d, label]] : [];
    }),
  );
}

type MyWeek = Awaited<ReturnType<typeof publishedWeek>>;
type AwayShift = Awaited<ReturnType<typeof myAwayShifts>>[number];

/**
 * SES jours changés (v0.395) : dernière alerte reçue, et changements pas encore signalés (l'alerte part 10 min après). Chaque
 * restaurant où il travaille envoie la sienne : l'horaire changé d'un service en prêt sonnait sans se voir ici (tour 192).
 */
async function myChangedDays(
  ctx: AccessContext,
  w: MyWeek,
  o: {
    others: AwayShift[];
    absences: { date: string; kind: string; part: string }[];
    homes: ReadonlyMap<string, string>;
  },
  dbx: DB,
): Promise<{ at: Date; days: string[]; avant: Record<string, string> } | null> {
  const N = schema.planningNotices,
    W = schema.planningWeeks;
  const notices = await dbx
    .select({
      est: N.establishmentId,
      lines: N.lines,
      changedDays: N.changedDays,
      notifiedAt: N.notifiedAt,
      changedAt: W.changedAt,
    })
    .from(N)
    .innerJoin(W, and(eq(W.establishmentId, N.establishmentId), eq(W.weekStart, N.weekStart), isNotNull(W.publishedAt)))
    .where(and(eq(N.organizationId, ctx.organizationId), eq(N.employeeId, w.me.id), eq(N.weekStart, w.monday)));
  const own = w.people.find((p) => p.isMe)?.shifts ?? [];
  let at: Date | null = null;
  const days = new Set<string>();
  const avant: Record<string, string> = {};
  for (const n of notices) {
    const here = n.est === w.me.establishmentId;
    if (here && !w.published) continue;
    const now = here
      ? weekLines(w.monday, own, o.absences)
      : weekLines(
          w.monday,
          o.others.filter((s) => s.establishmentId === n.est),
          keptAbsences(o.absences, n.lines, (d) => o.homes.get(d) === n.est),
        );
    const live = changedDays(n.lines, now);
    const mine = [...n.changedDays, ...live];
    if (!mine.length) continue;
    for (const d of mine) {
      days.add(d);
      const l = n.lines.find((x) => x.date === d);
      // Pas encore annoncé : ce qu'il a lu est la version gardée.
      const lu = live.includes(d) ? (l?.text ?? "") : l?.avant;
      if (lu !== undefined) avant[d] = lu;
    }
    const when = live.length && n.changedAt ? n.changedAt : n.notifiedAt;
    if (!at || when > at) at = when;
  }
  return at ? { at, days: [...days].sort(), avant } : null;
}

/**
 * Notes du jour (tour 192) : celle du restaurant où il travaille ce jour-là. En prêt, il lisait la note de son restaurant
 * habituel, jamais celle de l'endroit où il allait. Un jour sans service garde la note de son restaurant.
 */
async function myNotes(
  ctx: AccessContext,
  w: MyWeek,
  o: { mine: { date: string }[]; others: AwayShift[]; homes: ReadonlyMap<string, string> },
  dbx: DB,
): Promise<Record<string, string>> {
  const awayDays = new Set(o.others.map((s) => s.date));
  const here = (d: string) =>
    o.mine.some((s) => s.date === d) || (!awayDays.has(d) && o.homes.get(d) === w.me.establishmentId);
  const notes = Object.fromEntries(Object.entries(w.notes).filter(([d]) => here(d)));
  if (!o.others.length) return notes;
  const D = schema.planningDayNotes;
  const rows = await dbx
    .select({ est: D.establishmentId, date: D.date, text: D.text })
    .from(D)
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        inArray(D.establishmentId, [...new Set(o.others.map((s) => s.establishmentId))]),
        inArray(D.date, [...awayDays]),
      ),
    );
  for (const r of rows) {
    const s = o.others.find((x) => x.establishmentId === r.est && x.date === r.date);
    if (!s) continue;
    const before = notes[r.date];
    // Deux restaurants le même jour : chaque note dit d'où elle vient.
    notes[r.date] = before ? `${before} · ${s.place} : ${r.text}` : r.text;
  }
  return notes;
}

/**
 * Application « Mon planning » (v0.235) : seulement les shifts, absences et notes du jour du salarié lui-même,
 * pour la semaine publiée de `anyDate`. Aucun nom de collègue n'en sort.
 */
export async function myPlanningWeek(ctx: AccessContext, anyDate: string, dbx: DB = defaultDb) {
  const w = await readWeek(ctx, anyDate, dbx, true);
  const mine = w.people.find((p) => p.isMe);
  // Audit RH v0.632 : shifts « en prêt » dans un autre restaurant de la même société, montrés dès que ce restaurant a
  // publié la semaine (sans eux, le salarié prêté ne voyait pas où il travaillait).
  const [others, transfers] = await Promise.all([
    myAwayShifts(ctx, w.me, w.monday, dbx),
    employeeTransfers(ctx.organizationId, dbx, w.me.id),
  ]);
  const homes = new Map(w.days.map((d) => [d, homeOn(transfers, w.me, d)]));
  // Un shift d'avant sa mutation se passait dans son restaurant de l'époque : ce n'est pas un prêt (tour 88).
  const away = others.map(({ establishmentId, ...s }) => ({ ...s, loan: homes.get(s.date) !== establishmentId }));
  const shifts = [
    ...(mine?.shifts ?? []).map((s) => ({ ...s, place: null as string | null, loan: false })),
    ...away,
  ].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  const moved = [...homes.values()].some((est) => est !== w.me.establishmentId);
  const before = moved ? await myWeekBeforeTransfer(ctx, w.me, w.monday, homes, dbx) : null;
  const absences = moved ? (before?.absences ?? []) : (mine?.absences ?? []);
  return {
    firstName: w.me.firstName,
    monday: w.monday,
    days: w.days,
    holidays: await weekHolidays(w.me.establishmentId, w.days, dbx),
    published: moved ? !!before || shifts.length > 0 : w.published || away.length > 0,
    // Prêté ailleurs, mais son propre restaurant n'a rien publié : ses autres jours ne sont pas libres, ils sont inconnus.
    ownPublished: moved ? !!before?.complete : w.published,
    changedAt: w.changedAt,
    myChange: await myChangedDays(ctx, w, { others, absences, homes }, dbx),
    notes: await myNotes(ctx, w, { mine: mine?.shifts ?? [], others, homes }, dbx),
    shifts,
    absences,
    minutes: shifts.reduce((n, s) => n + s.minutes, 0),
  };
}

/**
 * Service de la nuit déjà fini avant l'heure prévue : départ pointé, heures validées ou absence constatée par le responsable.
 * Sans cela, « Votre service en cours » restait affiché jusqu'à la fin prévue (tour 69).
 */
export async function myNightShiftOver(
  ctx: AccessContext,
  shift: { date: string; startTime: string; endTime: string; validated: boolean; noShow: boolean },
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (shift.validated || shift.noShow) return true;
  const me = await requireMe(ctx, dbx);
  const C = schema.clockEvents;
  // Le dernier geste depuis le début de ce service : un départ suivi d'un retour n'est pas une fin de service.
  const [last] = await dbx
    .select({ kind: C.kind })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.employeeId, me.id),
        eq(C.day, shift.date),
        ne(C.status, "annule"),
        gte(C.at, shiftInstants(shift.date, shift.startTime, shift.endTime).start),
      ),
    )
    .orderBy(desc(C.at))
    .limit(1);
  return last?.kind === "out";
}

/* ── Annuaire ──────────────────────────────────────────────────────────── */

/** Collègues en poste (contrat en cours) des établissements accessibles : nom, équipe, poste, compte pour écrire. Pas de coordonnées personnelles. */
export async function directory(ctx: AccessContext, q = "", dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const rows = await dbx
    .select({ e: schema.employees, user: { id: schema.users.id, disabledAt: schema.users.disabledAt } })
    .from(schema.employees)
    .leftJoin(schema.users, eq(schema.users.id, schema.employees.userId))
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), isNull(schema.employees.archivedAt)))
    .orderBy(asc(schema.employees.team), asc(ordreNom(schema.employees.firstName)));
  const visible = rows.filter((r) => canAccessEstablishment(ctx, r.e.establishmentId));
  const ids = visible.map((r) => r.e.id);
  const contracts = ids.length
    ? await dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids))
    : [];
  const t = todayParis(),
    needle = q.trim().toLowerCase();
  return visible
    .map((r) => {
      const current = contracts.find((c) => c.employeeId === r.e.id && isActiveOn(c, t));
      return {
        id: r.e.id,
        firstName: r.e.firstName,
        lastName: r.e.lastName,
        team: r.e.team,
        position: current?.position ?? null,
        active: !!current,
        userId: r.user && !r.user.disabledAt ? r.user.id : null,
        isMe: r.e.userId === ctx.userId,
      };
    })
    .filter(
      (p) => p.active && (!needle || trouveMots(`${p.firstName} ${p.lastName} ${p.team} ${p.position ?? ""}`, needle)),
    );
}

/* ── Mon planning dans l'agenda du téléphone (v0.632) ─────────────────── */

/** Semaines exportées : la semaine en cours et les 4 suivantes (seules les semaines publiées ont des shifts). */
export const MY_CALENDAR_WEEKS = 5;

/** La semaine de ce lundi fait-elle partie du fichier d'agenda (celle en cours et les 4 suivantes) ? */
export const inMyCalendar = (monday: string, today: string) => {
  const first = mondayOf(today);
  return monday >= first && monday < addDays(first, 7 * MY_CALENDAR_WEEKS);
};

/** Shifts publiés du salarié, de la semaine de `today` aux 4 suivantes, prêts pour le fichier .ics. */
export async function myCalendarShifts(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const me = await requireMe(ctx, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, me.establishmentId));
  const monday = mondayOf(isoDate.parse(today));
  const weeks = await Promise.all(
    Array.from({ length: MY_CALENDAR_WEEKS }, (_, i) => myPlanningWeek(ctx, addDays(monday, 7 * i), dbx)),
  );
  return {
    home: est?.name ?? "",
    shifts: weeks.flatMap((w) =>
      w.published
        ? w.shifts.map((s) => ({
            id: s.id,
            date: s.date,
            startTime: s.startTime,
            endTime: s.endTime,
            team: s.team,
            tag: s.tag,
            place: s.place,
            loan: s.loan,
          }))
        : [],
    ),
  };
}
