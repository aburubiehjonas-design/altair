/**
 * Émargement (v0.176).
 * - Borne « shifts du jour » : chaque shift prévu aujourd'hui, son statut (à venir, en retard, en cours, terminé), et les autres
 *   salariés actifs, sans shift prévu (ils peuvent toujours pointer : photo et signature, sans code depuis la v0.176).
 * - Rapport d'émargement du responsable : planifié, émargé (pointages), contrôle (photo et signature de l'arrivée et du départ),
 *   heures réelles proposées puis validées. La validation écrit les heures réelles du shift (validateShift) :
 *   la préparation de la paie et la masse salariale prennent ces heures validées en priorité.
 */
import { groupBy } from "@/lib/cache/memo";
import { plannedVu } from "@/lib/team/planning";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { mapLimit } from "@/lib/db/concurrency";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { awayAtStart, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  buildSessions,
  nextArrival,
  parisHHMM,
  serviceDay,
  parisDate,
  punchDayCandidates,
  resolvePunchDay,
  startsSoon,
  type ClockKind,
  type ClockSession,
} from "@/lib/team/clock";
import {
  assignSessions,
  instantMinutes,
  shiftRange,
  emargementStatus,
  initials,
  kioskStatus,
  missedShift,
  forgottenArrival,
  matchesPlan,
  offPlan,
  realDuration,
  suggestReal,
  type EmargementStatus,
  type KioskStatus,
  type PlannedShift,
} from "@/lib/team/emargement";
import { punchChoices } from "@/lib/team/missed-out";
import { requireEstablishment } from "@/lib/services/core/scope";
import { readPhotoMode } from "@/lib/services/team/clock-preuves";
import { unvalidateShift, validateShift } from "@/lib/services/team/planning-validation";
import { DomainError, raisonLisible } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { souffleur } from "@/lib/web/souffleur";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const nameOf = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${(e.lastName || e.birthName).toUpperCase()}`.trim();

export class EmargementError extends DomainError {}

/* ───────────── Borne : shifts du jour ───────────── */

export type KioskCard = {
  employeeId: string;
  name: string;
  initials: string;
  team: string;
  planned: { start: string; end: string; breakMinutes: number }[];
  clocked: { in: string | null; out: string | null; breakMinutes: number | null };
  status: KioskStatus;
  /** Début d'un shift du jour déjà fini sans aucun pointage (AP-12), sinon null. */
  missed: string | null;
  next: ClockKind[];
  /** Départ d'hier jamais pointé (appli Planning, tour 129) : l'arrivée du jour est proposée aussi. */
  eve: boolean;
  /** Service fini sans départ pointé (tour 177) ; `restart` : le service suivant commence, son arrivée est proposée. Absent d'une copie d'avant. */
  overdue?: { end: string; restart: string | null } | null;
  /** Début de la pause en cours (ISO), sinon null : une longue pause est rappelée avant le départ (tour 131). */
  breakSince: string | null;
  /** Début d'un service commencé depuis une heure sans arrivée pointée, sinon null (tour 133). */
  forgottenIn: string | null;
  mealTaken: boolean | null;
};

/** Shifts du jour pour la borne : seulement prénom, nom, équipe et horaires (rien de sensible). */
export async function kioskBoard(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.kiosk");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const day = serviceDay(now);
  const [staff, shiftRows, events] = await Promise.all([
    dbx
      .select({
        id: schema.employees.id,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
        birthName: schema.employees.birthName,
        team: schema.employees.team,
        home: schema.employees.establishmentId,
      })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          // Audit RH v0.632 : salariés de l'établissement, et ceux prêtés qui y ont un shift aujourd'hui
          // (ou hier, s'ils finissent leur service de nuit après 5 h : voir plus bas).
          or(
            eq(schema.employees.establishmentId, establishmentId),
            inArray(
              schema.employees.id,
              dbx
                .select({ id: sql<string>`${schema.shifts.employeeId}` })
                .from(schema.shifts)
                .where(
                  and(
                    eq(schema.shifts.organizationId, ctx.organizationId),
                    eq(schema.shifts.establishmentId, establishmentId),
                    inArray(schema.shifts.date, [...new Set([day, ...punchDayCandidates(now)])]),
                    isNotNull(schema.shifts.employeeId),
                  ),
                ),
            ),
          ),
          isNull(schema.employees.archivedAt),
        ),
      ),
    dbx
      .select({ s: schema.shifts, away: awayAtStart() })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          // Avant 5 h, le jour du calendrier aussi : qui ouvre à 4 h 30 est attendu ce matin (tour 18).
          inArray(schema.shifts.date, [...new Set([day, parisDate(now)])]),
          expectedShift(),
        ),
      ),
    dbx
      .select()
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.organizationId, ctx.organizationId),
          eq(schema.clockEvents.establishmentId, establishmentId),
          inArray(schema.clockEvents.day, [...new Set([day, ...punchDayCandidates(now)])]),
          ne(schema.clockEvents.status, "annule"),
        ),
      )
      .orderBy(asc(schema.clockEvents.at)),
  ]);
  const shifts = shiftRows.map((r) => r.s),
    away = new Set(shiftRows.filter((r) => r.away).map((r) => r.s.id));
  const cards: KioskCard[] = [];
  for (const p of staff) {
    const own = shifts.filter((s) => s.employeeId === p.id);
    const opener = parisDate(now) !== day && own.some((s) => s.date !== day && startsSoon(s.startTime, parisHHMM(now)));
    const planDay = opener ? parisDate(now) : day;
    const mine = own.filter((s) => s.date === planDay).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const all = events.filter((e) => e.employeeId === p.id);
    // RH-05 : service de nuit encore ouvert depuis la veille → la borne propose la pause ou le départ, pas l'arrivée.
    const lastOf = (d: string) => {
      const l = all.filter((e) => e.day === d).at(-1);
      return l ? { kind: l.kind as ClockKind, at: l.at } : null;
    };
    const myDay = resolvePunchDay(now, null, lastOf, opener);
    const ev = all.filter((e) => e.day === myDay);
    const last = ev[ev.length - 1] ?? null;
    // Prêté hier seulement : gardé tant que son service est ouvert (il doit pouvoir pointer son départ), pas après.
    if (p.home !== establishmentId && !mine.length && (!last || last.kind === "out")) continue;
    const { sessions } = buildSessions(ev.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const firstIn = ev.find((e) => e.kind === "in");
    const lastOut = last?.kind === "out" ? last : null;
    const closed = sessions.filter((s) => s.end);
    cards.push({
      employeeId: p.id,
      name: nameOf(p),
      initials: initials(p.firstName, p.lastName || p.birthName),
      team: p.team,
      planned: mine.map((s) => ({ start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes })),
      clocked: {
        in: firstIn ? parisHHMM(firstIn.at) : null,
        out: lastOut ? parisHHMM(lastOut.at) : null,
        breakMinutes: closed.length ? closed.reduce((t, s) => t + s.breakMinutes, 0) : null,
      },
      status: kioskStatus({
        shifts: mine.map((s) => awaited(s, away)),
        last: last ? { kind: last.kind as ClockKind, at: last.at } : null,
        now,
        day: planDay,
      }),
      missed: missedShift({
        shifts: mine.map((s) => awaited(s, away)),
        last: last ? { kind: last.kind as ClockKind, at: last.at } : null,
        now,
        day: planDay,
      }),
      ...punchChoices(last ? { kind: last.kind as ClockKind, at: last.at } : null, myDay, now, mine, opener),
      forgottenIn: forgottenArrival({
        shifts: mine.map((s) => awaited(s, away)),
        last: last ? { kind: last.kind as ClockKind, at: last.at } : null,
        now,
        day: planDay,
      }),
      breakSince: last?.kind === "break_start" ? last.at.toISOString() : null,
      mealTaken: lastOut?.mealTaken ?? null,
    });
  }
  cards.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return {
    establishment: { id: est.id, name: est.name },
    day,
    syncedAt: now.toISOString(),
    cards,
    photoMode: await readPhotoMode(ctx.organizationId, establishmentId, dbx),
    // RHP-03 (v0.596) : retards et shifts passés sans pointage, comptés ensemble.
    late: cards.filter((c) => c.planned.length && (c.status === "en_retard" || c.status === "absent")).length,
  };
}

const toPlanned = (s: typeof schema.shifts.$inferSelect): PlannedShift => ({
  id: s.id,
  startTime: s.startTime,
  endTime: s.endTime,
  breakMinutes: s.breakMinutes,
});

/**
 * Service tel qu'il est attendu : absent le matin, un salarié dont le service va jusqu'au soir n'est attendu qu'à 14 h, début
 * de la demi-journée. Avant, la borne et l'Émargement le disaient en retard dès l'heure prévue (C02-075).
 */
const HALF_DAY = "14:00";
export const awaited = (s: typeof schema.shifts.$inferSelect, away: ReadonlySet<string>): PlannedShift =>
  away.has(s.id) && s.startTime < HALF_DAY && (s.endTime > HALF_DAY || s.endTime <= s.startTime)
    ? { ...toPlanned(s), startTime: HALF_DAY }
    : toPlanned(s);

/* ───────────── Responsable : rapport d'émargement ───────────── */

export type EmargementPunch = {
  id: string;
  kind: ClockKind;
  time: string;
  source: string;
  status: string;
  offPlan: boolean;
  photo: boolean;
  signature: boolean;
  reason: string | null;
};
export type EmargementRow = {
  key: string;
  day: string;
  shiftId: string | null;
  employee: { id: string; name: string; team: string };
  planned: { start: string; end: string; breakMinutes: number } | null;
  clocked: { in: EmargementPunch | null; out: EmargementPunch | null; breakMinutes: number | null; open: boolean };
  punches: EmargementPunch[];
  real: {
    start: string;
    end: string;
    breakMinutes: number;
    breakClocked: boolean;
    /** Fin de pause oubliée : la pause proposée va jusqu'au départ, à vérifier. */
    breakUnended?: boolean;
    farFromPlan?: string;
    source: "valide" | "pointage" | "prevu";
  } | null;
  duration: number | null;
  noShow: boolean;
  meals: number;
  mealTaken: boolean;
  status: EmargementStatus;
};

/** Shifts, pointages, salariés et preuves de plusieurs journées, lus en deux allers-retours (droits vérifiés par l'appelant). */
async function loadEmargement(ctx: AccessContext, establishmentId: string, days: string[], dbx: DB) {
  const S = schema.shifts,
    CE = schema.clockEvents;
  const [shiftRows, events] = await Promise.all([
    dbx
      .select({ s: S, away: awayAtStart() })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, establishmentId),
          inArray(S.date, days),
          expectedShift(),
        ),
      ),
    dbx
      .select()
      .from(CE)
      .where(
        and(eq(CE.organizationId, ctx.organizationId), eq(CE.establishmentId, establishmentId), inArray(CE.day, days)),
      )
      .orderBy(asc(CE.at)),
  ]);
  const shifts = shiftRows.map((r) => r.s);
  const ids = [
    ...new Set([...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])), ...events.map((e) => e.employeeId)]),
  ];
  const proofs = (T: typeof schema.clockEventPhotos | typeof schema.clockEventSignatures) =>
    events.length
      ? dbx
          .select({ id: T.eventId })
          .from(T)
          .innerJoin(CE, eq(CE.id, T.eventId))
          .where(
            and(
              eq(T.organizationId, ctx.organizationId),
              eq(CE.establishmentId, establishmentId),
              inArray(CE.day, days),
            ),
          )
      : Promise.resolve([]);
  const [people, photos, signatures] = await Promise.all([
    ids.length
      ? dbx
          .select()
          .from(schema.employees)
          .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
      : Promise.resolve([]),
    proofs(schema.clockEventPhotos),
    proofs(schema.clockEventSignatures),
  ]);
  return {
    shiftsBy: groupBy(shifts, (s) => s.date),
    away: new Set(shiftRows.filter((r) => r.away).map((r) => r.s.id)),
    eventsBy: groupBy(events, (e) => e.day),
    people,
    hasPhoto: new Set(photos.map((p) => p.id)),
    hasSign: new Set(signatures.map((p) => p.id)),
  };
}

/** Journée d'émargement d'un établissement : une ligne par shift prévu, plus les pointages sans shift. */
export async function emargementDay(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  return dayRows(ctx, d, now, await loadEmargement(ctx, establishmentId, [d], dbx));
}

/** Lignes d'une journée à partir des données déjà lues. */
function dayRows(ctx: AccessContext, d: string, now: Date, data: Awaited<ReturnType<typeof loadEmargement>>) {
  const today = serviceDay(now);
  const { hasPhoto, hasSign, away } = data;
  const shifts = data.shiftsBy.get(d) ?? [],
    events = data.eventsBy.get(d) ?? [];
  // Rangés par personne : relire toute la journée pour chacune coûtait (salariés × services) à une grande équipe (C10-167).
  const shiftsOf = groupBy(shifts, (s) => s.employeeId ?? ""),
    eventsOf = groupBy(events, (e) => e.employeeId);
  const people = data.people.filter((p) => shiftsOf.has(p.id) || eventsOf.has(p.id));

  const rows: EmargementRow[] = [];
  for (const p of people) {
    const mine = [...(shiftsOf.get(p.id) ?? [])].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const ev = eventsOf.get(p.id) ?? [];
    const counted = ev.filter((e) => e.status === "ok");
    const { sessions } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const { byShift, unassigned } = assignSessions(mine.map(toPlanned), sessions, now, d);
    const employee = { id: p.id, name: nameOf(p), team: p.team };
    const punchOf = (e: (typeof ev)[number], planned: string | null): EmargementPunch => ({
      id: e.id,
      kind: e.kind as ClockKind,
      time: parisHHMM(e.at),
      source: e.source,
      status: e.status,
      reason: e.reason ?? e.cancelReason,
      offPlan: planned !== null && offPlan(planned, e.at),
      photo: hasPhoto.has(e.id),
      signature: hasSign.has(e.id),
    });
    // Départ oublié, puis une autre arrivée : la période s'arrête là. Sans cela, le midi prenait le départ du soir (tour 36).
    // Deux arrivées de suite sur le même service : la personne est encore au travail, rien n'est oublié pour l'instant.
    const forgotten = (list: ClockSession[]) => {
      const last = list.at(-1);
      return !!last && list.some((x) => !x.end) && !!(last.end ?? nextArrival(last, sessions));
    };
    const within = (list: ClockSession[]) => {
      if (!list.length) return [] as typeof ev;
      const last = list[list.length - 1]!,
        from = list[0]!.start,
        before = nextArrival(last, sessions),
        to = last.end ?? now;
      return ev.filter((e) => e.at >= from && (before ? e.at < before : e.at <= to));
    };
    const build = (s: (typeof shifts)[number] | null, list: ClockSession[], evs: typeof ev): EmargementRow => {
      const valid = evs.filter((e) => e.status !== "annule");
      const inEv = valid.find((e) => e.kind === "in") ?? null;
      const outEv = [...valid].reverse().find((e) => e.kind === "out") ?? null;
      const planned = s ? { start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes } : null;
      const closed = list.filter((x) => x.end);
      const suggestion = s ? suggestReal(toPlanned(s), list, d) : null;
      const real: EmargementRow["real"] = s?.validatedAt
        ? s.noShow || !s.actualStart || !s.actualEnd
          ? null
          : {
              start: s.actualStart,
              end: s.actualEnd,
              breakMinutes: s.actualBreakMinutes ?? 0,
              breakClocked: true,
              source: "valide",
            }
        : suggestion
          ? { ...suggestion, source: "pointage" }
          : null;
      return {
        day: d,
        key: s?.id ?? `sans-shift-${p.id}`,
        shiftId: s?.id ?? null,
        employee,
        planned,
        clocked: {
          in: inEv ? punchOf(inEv, planned?.start ?? null) : null,
          out: outEv ? punchOf(outEv, planned?.end ?? null) : null,
          breakMinutes: closed.length ? closed.reduce((t, x) => t + x.breakMinutes, 0) : null,
          open: list.some((x) => !x.end),
        },
        punches: evs.map((e) => punchOf(e, null)),
        real,
        duration: real ? realDuration(real.start, real.end, real.breakMinutes, d) : null,
        noShow: !!s?.noShow,
        meals: s?.meals ?? 0,
        mealTaken: valid.some((e) => e.kind === "out" && e.mealTaken === true),
        status: emargementStatus({
          shift: s ? awaited(s, away) : null,
          validated: !!s?.validatedAt,
          noShow: !!s?.noShow,
          sessions: list,
          pending: evs.some((e) => e.status === "a_valider"),
          cancelled: evs.length > 0 && !valid.length,
          forgotOut: forgotten(list),
          day: d,
          today,
          now,
        }),
      };
    };
    if (mine.length === 1) {
      // Un seul shift : tous les pointages du jour s'y rattachent (y compris ceux à valider ou annulés, pour le contrôle).
      rows.push(build(mine[0]!, sessions, ev));
    } else {
      // Coupure : chaque pointage va sur un seul service. Ceux qui ne sont dans aucune période (à valider, annulés) vont
      // au service le plus proche ; avant, ils n'apparaissaient sur aucune ligne.
      const own = new Map<string, typeof ev>(mine.map((s) => [s.id, within(byShift.get(s.id) ?? [])]));
      const placed = new Set([...own.values()].flat().map((e) => e.id));
      const ranges = mine.map(shiftRange);
      for (const e of ev) {
        if (!mine.length || placed.has(e.id)) continue;
        const at = instantMinutes(e.at, d);
        // Distance au service : nulle pendant le service, sinon à la borne la plus proche.
        const far = ranges.map((r) => Math.max(0, r.start - at, at - r.end));
        const s = mine[far.indexOf(Math.min(...far))]!;
        own.set(
          s.id,
          [...own.get(s.id)!, e].sort((a, b) => a.at.getTime() - b.at.getTime()),
        );
      }
      for (const s of mine) rows.push(build(s, byShift.get(s.id) ?? [], own.get(s.id)!));
      if (!mine.length && ev.length) rows.push(build(null, unassigned, ev));
    }
  }
  rows.sort(
    (a, b) =>
      a.employee.name.localeCompare(b.employee.name, "fr") ||
      (a.planned?.start ?? "").localeCompare(b.planned?.start ?? ""),
  );
  return {
    day: d,
    today,
    rows,
    pendingOffline: events.filter((e) => e.status === "a_valider").length,
    toProcess: rows.filter((r) => r.status === "a_traiter").length,
    canValidate: hasPermission(ctx, "team.manage"),
  };
}

const itemSchema = z.object({
  shiftId: z.string().uuid("Shift invalide"),
  noShow: z.boolean().default(false),
  actualStart: z.string().optional().nullable(),
  actualEnd: z.string().optional().nullable(),
  actualBreakMinutes: z.union([z.number(), z.string()]).optional().nullable(),
  meals: z.union([z.number(), z.string()]).optional(),
  /** Horaires prévus affichés sur la ligne (`shiftVu`) : prolongé depuis par un collègue, le shift est refusé (C12-075). */
  vu: z.string().max(300).optional().nullable(),
});

/**
 * Valide en une fois les shifts cochés avec leurs heures réelles (ou « pas venu »). Chaque shift passe par validateShift
 * (droits, établissement, contrôles, audit). Les erreurs n'arrêtent pas les autres lignes.
 */
export async function validateEmargement(ctx: AccessContext, items: z.input<typeof itemSchema>[], dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  if (!hasPermission(ctx, "team.manage"))
    throw new EmargementError("Valider l'émargement demande le droit de gérer le planning.");
  if (!items.length) throw new EmargementError("Cochez au moins un shift.");
  if (items.length > 200) throw new EmargementError("200 shifts au plus en une fois.");
  // Quatre shifts à la fois (audit vitesse, tour 21) : « Tout valider » en fin de mois en envoie plusieurs centaines. Le même
  // shift envoyé deux fois garde l'ordre d'avant : la deuxième validation retrouve la première.
  const limit = new Set(items.map((x) => x?.shiftId)).size === items.length ? 4 : 1;
  const refusals = await mapLimit(dbx, items, limit, async (raw) => {
    try {
      const v = itemSchema.parse(raw);
      await validateShift(
        ctx,
        v.shiftId,
        v.noShow
          ? { noShow: true }
          : {
              actualStart: v.actualStart,
              actualEnd: v.actualEnd,
              actualBreakMinutes: v.actualBreakMinutes,
              meals: v.meals ?? 0,
            },
        dbx,
        v.vu,
      );
      return null;
    } catch (e) {
      return { shiftId: String(raw?.shiftId ?? ""), message: raisonLisible(e, PANNE) };
    }
  });
  const failed = refusals.filter((r) => r !== null);
  const validated = items.length - failed.length;
  return { validated, errors: await namedRefusals(ctx, failed, dbx), failed: failed.map((x) => x.shiftId) };
}

const PANNE = "erreur technique, rien n'a été enregistré pour ce shift";

/** « Ana MARTIN, 24/12 : la pause dépasse… » : sur vingt shifts validés ensemble, on sait lequel reprendre. */
async function namedRefusals(ctx: AccessContext, failed: { shiftId: string; message: string }[], dbx: DB) {
  const ids = failed.map((x) => x.shiftId).filter((id) => z.string().uuid().safeParse(id).success);
  const S = schema.shifts,
    E = schema.employees;
  const people = ids.length
    ? await dbx
        .select({
          id: S.id,
          date: S.date,
          firstName: E.firstName,
          lastName: E.lastName,
          birthName: E.birthName,
        })
        .from(S)
        .innerJoin(E, eq(E.id, S.employeeId))
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            inArray(S.id, ids),
            // Shift d'un établissement hors de l'accès : refusé sans dire de qui il s'agit (audit 360°, C13-055).
            ctx.establishmentIds ? inArray(S.establishmentId, ctx.establishmentIds) : undefined,
          ),
        )
    : [];
  const who = new Map(people.map((p) => [p.id, `${nameOf(p)}, ${p.date.slice(8)}/${p.date.slice(5, 7)}`]));
  return failed.map((x) => (who.has(x.shiftId) ? `${who.get(x.shiftId)} : ${x.message}` : x.message));
}

/**
 * Journées qui collent au planning (audit RH R-17) : shifts « à traiter » d'un établissement entre deux dates (au plus
 * jusqu'à la veille), pointés à l'arrivée et au départ à un quart d'heure près. Les journées sans pointage n'y sont jamais.
 */
export async function matchingShifts(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  const a = isoDate.parse(from),
    b = isoDate.parse(to);
  const today = serviceDay(now);
  const items: {
    shiftId: string;
    actualStart: string;
    actualEnd: string;
    actualBreakMinutes: number;
    meals: number;
    vu: string;
    name: string;
    date: string;
    planned: { start: string; end: string };
  }[] = [];
  await requireEstablishment(ctx, establishmentId, dbx);
  // Seules les journées qui ont à la fois un service à valider et un pointage sont relues (avant : les 35 jours du mois,
  // un par un). Un mois déjà validé ne coûte plus qu'une lecture.
  const S = schema.shifts,
    CE = schema.clockEvents;
  const dates = (
    await dbx
      .selectDistinct({ date: S.date })
      .from(S)
      .innerJoin(
        CE,
        and(
          eq(CE.organizationId, S.organizationId),
          eq(CE.establishmentId, S.establishmentId),
          eq(CE.employeeId, S.employeeId),
          eq(CE.day, S.date),
          eq(CE.status, "ok"),
        ),
      )
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, establishmentId),
          gte(S.date, a),
          lte(S.date, b),
          lt(S.date, today),
          isNull(S.validatedAt),
        ),
      )
      .orderBy(asc(S.date))
  ).map((x) => x.date);
  const souffler = souffleur();
  // Audit vitesse du 23/12/2026 : toutes les journées lues ensemble (avant : cinq requêtes par jour du mois), par mois au plus.
  for (let i = 0; i < dates.length; i += 31) {
    const part = dates.slice(i, i + 31);
    const data = await loadEmargement(ctx, establishmentId, part, dbx);
    const rows: EmargementRow[] = [];
    for (const d of part) {
      await souffler();
      rows.push(...dayRows(ctx, d, now, data).rows);
    }
    for (const r of rows) {
      if (!r.shiftId || r.status !== "a_traiter" || !r.planned || r.real?.source !== "pointage") continue;
      if (!matchesPlan(r.planned, r.real)) continue;
      items.push({
        shiftId: r.shiftId,
        actualStart: r.real.start,
        actualEnd: r.real.end,
        actualBreakMinutes: r.real.breakMinutes,
        meals: r.mealTaken ? Math.max(1, r.meals) : r.meals,
        vu: plannedVu(r.planned),
        name: r.employee.name,
        date: r.day,
        planned: { start: r.planned.start, end: r.planned.end },
      });
    }
  }
  return items;
}

/** Valide d'un coup les journées qui collent au planning (chaque shift passe par validateShift : droits, contrôles, audit). */
export async function validateMatching(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const items = await matchingShifts(ctx, establishmentId, from, to, now, dbx);
  if (!items.length) return { validated: 0, errors: [] as string[] };
  let validated = 0;
  const errors: string[] = [];
  for (let i = 0; i < items.length; i += 200) {
    const r = await validateEmargement(ctx, items.slice(i, i + 200), dbx);
    validated += r.validated;
    errors.push(...r.errors);
  }
  return { validated, errors };
}

/** Rouvre un shift validé (les heures réelles sont effacées, le shift repasse « à traiter »). */
export async function reopenEmargement(ctx: AccessContext, shiftId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await unvalidateShift(ctx, shiftId, reason, dbx);
}
