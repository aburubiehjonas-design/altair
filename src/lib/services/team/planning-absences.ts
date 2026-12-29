import { expectedElsewhere, tellHosts } from "@/lib/services/team/absence-ailleurs";
import { anneeInvraisemblable } from "@/lib/team/date-plausible";
import { answerByPlanning } from "@/lib/services/team/absence-reponse";
import { tellLeaveRestored, tellLeaveRemoved, tellPastAbsence } from "@/lib/services/team/alertes-salarie";
import { allFor } from "@/lib/db/concurrency";
import { and, eq, inArray, asc, or, isNull, gte, lte } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { contractEndedBefore, isActiveOn } from "@/lib/team/hr";
import { contractDates } from "@/lib/services/team/my-employee";
import {
  ABSENCE_KINDS,
  maxAbsenceDays,
  addDays,
  overlapsPart,
  blocksLeave,
  freeParts,
  mondayOf,
  weekDates,
} from "@/lib/team/planning";
import { departmentOf } from "@/lib/forecast/calendar";
import { type LeaveHoliday, holidaysInLeave } from "@/lib/team/leave-holidays";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { seulementRefus } from "@/lib/errors";
import { isUuid, PlanningError, isoDate } from "@/lib/services/team/planning-commun";
import {
  openAbsencePeriod,
  type AbsenceKindCode,
  markAbsenceChanged,
  openPeriod,
  markChanged,
  loadEmployeeIn,
} from "@/lib/services/team/planning-shifts-commun";

/** Absence déjà posée un jour donné, gardée ou remplacée par une nouvelle. */
export type PostedAbsence = { date: string; kind: string; part: string };
type AbsencePart = "journee" | "matin" | "apres_midi";
type AbsenceRow = Pick<typeof schema.planningAbsences.$inferSelect, "date" | "kind" | "part" | "note" | "createdBy">;

/** L'autre moitié d'une absence d'une journée quand une demi-journée vient dessus : elle garde son motif (C02-277). */
const otherHalf = (x: AbsenceRow, taken: string): AbsenceRow[] =>
  x.part !== "journee" || taken === "journee"
    ? []
    : [
        {
          date: x.date,
          kind: x.kind,
          part: taken === "matin" ? "apres_midi" : "matin",
          note: x.note,
          createdBy: x.createdBy,
        },
      ];
/** Ce qui a vraiment disparu : la moitié prise, pas toute la journée. */
const replacedParts = (rows: PostedAbsence[], part: string): PostedAbsence[] =>
  rows.map((x) => (x.part === "journee" ? { ...x, part } : x));

/**
 * Après la fin du dernier contrat, pas d'absence, comme pas de shift (tour 187) : une demande de congé acceptée après coup se posait
 * hors contrat, et diminuait les congés à payer au départ.
 */
async function assertUnderContract(ctx: AccessContext, employeeId: string, last: string, dbx: DB) {
  const ended = contractEndedBefore(await contractDates(ctx.organizationId, employeeId, dbx), last);
  if (ended)
    throw new PlanningError(
      `Contrat terminé le ${ended.split("-").reverse().join("/")} : pas d'absence après cette date. Choisissez des jours d'avant, ou saisissez d'abord un nouveau contrat sur la fiche.`,
    );
}

/**
 * Pose un repos ou une absence sur une ou plusieurs journées (du `date` au `until` inclus). Une saisie directe remplace
 * l'existant sur ces jours (`replaced` dit ce qui a disparu) ; une demi-journée ne remplace que sa moitié d'une absence
 * d'un autre motif (malade l'après-midi d'un congé : le matin reste en congé, C02-277). Avec `keepExisting` (demande acceptée, C02-074), un arrêt
 * maladie, un férié ou toute autre absence déjà posée reste : la nouvelle ne prend que les jours et demi-journées libres.
 */
export async function setAbsence(
  ctx: AccessContext,
  input: { employeeId: string; date: string; until?: string | null; kind: string; part?: string; note?: string | null },
  dbx: DB = defaultDb,
  opts: { /** Motif de la demande acceptée. */ keepExisting?: string } = {},
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(input.employeeId)) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, input.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const from = isoDate.parse(input.date),
    until = input.until ? isoDate.parse(input.until) : from;
  if (until < from) throw new PlanningError("La fin précède le début.");
  const annee = anneeInvraisemblable(from, { avant: 5, apres: 2 });
  if (annee) throw new PlanningError(annee);
  if (!ABSENCE_KINDS.some((k) => k.code === input.kind)) throw new PlanningError("Type d'absence obligatoire.");
  await openAbsencePeriod(dbx, ctx, e.id, e.establishmentId, { from, to: until });
  await assertUnderContract(ctx, e.id, until, dbx);
  const part = input.part && ["journee", "matin", "apres_midi"].includes(input.part) ? input.part : "journee";
  const days: string[] = [];
  const max = maxAbsenceDays(input.kind);
  for (let d = from; d <= until && days.length <= max; d = addDays(d, 1)) days.push(d);
  if (days.length > max)
    throw new PlanningError(
      max > 62 ? "Un an au maximum en une fois." : `${max} jours au maximum en une fois pour ce type d'absence.`,
    );
  const { kept, replaced, posted } = await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `absences:${e.id}`);
    const elsewhere = await expectedElsewhere(tx, ctx.organizationId, e, days);
    const A = schema.planningAbsences;
    const existing = await tx
      .select({ date: A.date, kind: A.kind, part: A.part, note: A.note, createdBy: A.createdBy })
      .from(A)
      .where(and(eq(A.organizationId, ctx.organizationId), eq(A.employeeId, e.id), inArray(A.date, days)))
      .orderBy(asc(A.date));
    const strong = existing.filter(
      (x) => overlapsPart(x.part, part) && blocksLeave(x.kind, opts.keepExisting ?? input.kind),
    );
    const plain = strong.map(({ date, kind, part }) => ({ date, kind, part }));
    const kept = opts.keepExisting ? plain : [];
    const otherHalves = opts.keepExisting ? [] : strong.flatMap((x) => otherHalf(x, part));
    const posted = days.flatMap((date) =>
      freeParts(
        part as AbsencePart,
        kept.filter((x) => x.date === date).map((x) => x.part),
      ).map((p) => ({ date, part: p })),
    );
    for (const p of ["journee", "matin", "apres_midi"] as const) {
      const on = posted.filter((x) => x.part === p).map((x) => x.date);
      if (!on.length) continue;
      await tx
        .delete(A)
        .where(
          and(
            eq(A.employeeId, e.id),
            inArray(A.date, on),
            p === "journee" ? undefined : or(eq(A.part, p), eq(A.part, "journee")),
          ),
        );
      await tx.insert(A).values(
        on.map((date) => ({
          organizationId: ctx.organizationId,
          employeeId: e.id,
          date,
          kind: input.kind as AbsenceKindCode,
          part: p,
          note: input.note?.trim() || null,
          createdBy: ctx.userId,
        })),
      );
    }
    if (otherHalves.length)
      await tx
        .insert(A)
        .values(otherHalves.map((h) => ({ ...h, organizationId: ctx.organizationId, employeeId: e.id })));
    await markAbsenceChanged(tx, ctx, e.id, e.establishmentId, days);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.set",
      entityType: "employee",
      entityId: e.id,
      // Ce qui a été remplacé reste lisible au journal (une saisie directe peut effacer un arrêt maladie).
      before: existing.length
        ? { absences: existing.map(({ date, kind, part }) => ({ date, kind, part })) }
        : undefined,
      after: { from, until, kind: input.kind, part, ...(kept.length ? { kept } : {}) },
    });
    await tellLeaveRestored(tx, ctx, e.id, days);
    await tellHosts(tx, ctx, e, days, elsewhere);
    if (!opts.keepExisting) {
      // Reposée à l'identique : rien n'a changé pour le salarié.
      const same = (d: string) => {
        const on = existing.filter((x) => x.date === d);
        return on.length === 1 && on[0]!.kind === input.kind && on[0]!.part === part;
      };
      await tellPastAbsence(
        tx,
        ctx,
        e.id,
        days.filter((d) => !same(d)),
      );
      await answerByPlanning(tx, ctx, e.id, { kind: input.kind, days });
    }
    return { kept, replaced: opts.keepExisting ? [] : replacedParts(plain, part), posted: posted.length };
  });
  // Congé payé posé sur un jour férié : compté comme un congé, le responsable en est averti (audit 360°, C02-011).
  return {
    holidays: await countedHolidays(ctx, e.establishmentId, { ...input, part, from, until }, dbx),
    kept,
    replaced,
    posted,
  };
}

async function countedHolidays(
  ctx: AccessContext,
  establishmentId: string,
  a: { kind: string; part: string; from: string; until: string },
  dbx: DB,
): Promise<LeaveHoliday[]> {
  const range = { kind: a.kind, part: a.part, startDate: a.from, endDate: a.until };
  if (a.kind !== "conge_paye" || a.part !== "journee") return [];
  const [r] = await dbx
    .select({ postalCode: schema.establishments.postalCode, unit: schema.leaveSettings.cpUnit })
    .from(schema.establishments)
    .leftJoin(schema.leaveSettings, eq(schema.leaveSettings.establishmentId, schema.establishments.id))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  return holidaysInLeave(range, r?.unit === "ouvres" ? "ouvres" : "ouvrables", departmentOf(r?.postalCode));
}

export async function removeAbsence(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  const [a] = await dbx
    .select({ a: schema.planningAbsences, est: schema.employees.establishmentId, e: schema.employees })
    .from(schema.planningAbsences)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
    .where(and(eq(schema.planningAbsences.id, id), eq(schema.planningAbsences.organizationId, ctx.organizationId)));
  if (!a) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.est, dbx);
  await openAbsencePeriod(dbx, ctx, a.a.employeeId, a.est, { from: a.a.date, to: a.a.date });
  await dbx.transaction(async (tx) => {
    const elsewhere = await expectedElsewhere(tx, ctx.organizationId, a.e, [a.a.date]);
    // Deux appuis en même temps : le second ne retire rien et ne prévient pas une seconde fois.
    const gone = await tx
      .delete(schema.planningAbsences)
      .where(eq(schema.planningAbsences.id, id))
      .returning({ id: schema.planningAbsences.id });
    if (!gone.length) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
    await markAbsenceChanged(tx, ctx, a.a.employeeId, a.est, [a.a.date]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.remove",
      entityType: "employee",
      entityId: a.a.employeeId,
      before: a.a,
    });
    await tellLeaveRemoved(tx, ctx, a.a.employeeId, [a.a.date]);
    await tellPastAbsence(tx, ctx, a.a.employeeId, [a.a.date]);
    await tellHosts(tx, ctx, a.e, [a.a.date], elsewhere);
  });
}

/* ───────── Absences en favori et repos prérempli (v0.318) ───────── */

/** Absences proposées en favori au-dessus de la grille (glisser sur une case), dans l'ordre de la liste des types. */
export async function planningFavoriteAbsences(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [e] = await dbx
    .select({ fav: schema.establishments.planningFavoriteAbsences })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  const fav = new Set(e?.fav ?? []);
  return ABSENCE_KINDS.filter((k) => fav.has(k.code)).map((k) => k.code);
}

/** Ajoute ou retire une absence des favoris du planning d'un établissement. */
export async function setPlanningFavoriteAbsence(
  ctx: AccessContext,
  establishmentId: string,
  kind: string,
  on: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!ABSENCE_KINDS.some((k) => k.code === kind)) throw new PlanningError("Type d'absence inconnu.");
  return dbx.transaction(async (tx) => {
    // C07-078 : deux étoiles touchées au même instant restent toutes les deux.
    await unSeulGeste(tx, `planning-favoris:${establishmentId}`);
    const before = await planningFavoriteAbsences(ctx, establishmentId, tx);
    const after = ABSENCE_KINDS.map((k) => k.code).filter((c) => (c === kind ? on : before.includes(c)));
    if (after.length > 12) throw new PlanningError("12 absences en favori au maximum.");
    await tx
      .update(schema.establishments)
      .set({ planningFavoriteAbsences: after })
      .where(
        and(
          eq(schema.establishments.id, establishmentId),
          eq(schema.establishments.organizationId, ctx.organizationId),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.favorite_absences",
      entityType: "establishment",
      entityId: establishmentId,
      before,
      after,
    });
    return after;
  });
}

/**
 * Préremplit le repos hebdomadaire d'une semaine (v0.318, demande du porteur du 11/12) : chaque jour marqué « indisponible »
 * dans les disponibilités de la fiche salarié reçoit un « Repos hebdomadaire », s'il n'a ni shift ni absence et que le salarié
 * est sous contrat ce jour-là. Chaque jour n'est traité qu'une fois (table planning_rest_prefills) : un repos déplacé ou supprimé
 * n'est jamais reposé. Rien n'est prérempli avant la semaine en cours, ni dans un mois clos, ni pour qui ne gère pas le planning.
 */
export async function prefillWeeklyRest(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: { today: string },
  dbx: DB = defaultDb,
) {
  if (!hasPermission(ctx, "team.manage")) return 0;
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6);
  if (monday < mondayOf(isoDate.parse(opts.today))) return 0;
  try {
    await openPeriod(dbx, ctx, establishmentId, { from: monday, to: sunday });
  } catch (e) {
    seulementRefus(e); // mois clos
    return 0;
  }
  const A = schema.employeeAvailabilities;
  const off = await dbx
    .select({ employeeId: A.employeeId, weekday: A.weekday })
    .from(A)
    .innerJoin(schema.employees, eq(schema.employees.id, A.employeeId))
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.status, "indisponible"),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    );
  if (!off.length) return 0;
  const ids = [...new Set(off.map((o) => o.employeeId))];
  const days = weekDates(monday);
  const P = schema.planningRestPrefills;
  const [done, contracts, shiftRows, absences] = await allFor(dbx, [
    () =>
      dbx
        .select({ employeeId: P.employeeId, date: P.date })
        .from(P)
        .where(and(inArray(P.employeeId, ids), gte(P.date, monday), lte(P.date, sunday))),
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () =>
      dbx
        .select({ employeeId: schema.shifts.employeeId, date: schema.shifts.date })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, ids),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        ),
    () =>
      dbx
        .select({ employeeId: schema.planningAbsences.employeeId, date: schema.planningAbsences.date })
        .from(schema.planningAbsences)
        .where(
          and(
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
  ]);
  const key = (e: string | null, d: string) => `${e}|${d}`;
  const handled = new Set(done.map((x) => key(x.employeeId, x.date)));
  const busy = new Set([...shiftRows, ...absences].map((x) => key(x.employeeId, x.date)));
  const todo: { employeeId: string; date: string; outcome: "pose" | "ignore" }[] = [];
  for (const o of off) {
    const date = days[o.weekday - 1];
    if (!date || handled.has(key(o.employeeId, date))) continue;
    if (!contracts.some((c) => c.employeeId === o.employeeId && isActiveOn(c, date))) continue;
    todo.push({ employeeId: o.employeeId, date, outcome: busy.has(key(o.employeeId, date)) ? "ignore" : "pose" });
  }
  if (!todo.length) return 0;
  const placed = todo.filter((t) => t.outcome === "pose");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(P)
      .values(todo.map((t) => ({ organizationId: ctx.organizationId, ...t })))
      .onConflictDoNothing();
    if (placed.length) {
      await tx
        .insert(schema.planningAbsences)
        .values(
          placed.map((t) => ({
            organizationId: ctx.organizationId,
            employeeId: t.employeeId,
            date: t.date,
            kind: "repos_hebdo" as const,
            part: "journee",
            note: "Prérempli selon les disponibilités",
            createdBy: ctx.userId,
          })),
        )
        .onConflictDoNothing();
      await markChanged(tx, ctx, establishmentId, monday);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "absence.prefill_rest",
        entityType: "establishment",
        entityId: establishmentId,
        after: { monday, days: placed },
      });
    }
  });
  return placed.length;
}

/**
 * Glisser-déposer d'un repos ou d'une absence sur la grille : déplace (ou copie) un bloc de jours d'un même salarié
 * vers un autre jour et/ou un autre salarié du même établissement, en gardant l'écart entre les jours.
 * Sur les jours d'arrivée, l'absence remplace celle qui s'y trouvait (comme `setAbsence`).
 */
export async function moveAbsences(
  ctx: AccessContext,
  ids: string[],
  to: { employeeId?: string; dayOffset: number; copy?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const list = [...new Set(ids)].filter(isUuid);
  if (!list.length || list.length > 62) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  if (!Number.isInteger(to.dayOffset) || Math.abs(to.dayOffset) > 366)
    throw new PlanningError("Jour d'arrivée invalide.");
  const rows = await dbx
    .select({ a: schema.planningAbsences, est: schema.employees.establishmentId })
    .from(schema.planningAbsences)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
    .where(
      and(inArray(schema.planningAbsences.id, list), eq(schema.planningAbsences.organizationId, ctx.organizationId)),
    );
  if (rows.length !== list.length) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  const from = rows[0]!;
  if (rows.some((r) => r.a.employeeId !== from.a.employeeId))
    throw new PlanningError("Un bloc d'absence ne concerne qu'un salarié.");
  await requireEstablishment(ctx, from.est, dbx);
  const target =
    to.employeeId && to.employeeId !== from.a.employeeId
      ? await loadEmployeeIn(ctx, to.employeeId, from.est, dbx)
      : null;
  const employeeId = target?.id ?? from.a.employeeId;
  if (!target && to.dayOffset === 0 && !to.copy) return { moved: 0, replaced: [] as PostedAbsence[] };
  const moves = rows.map((r) => ({ old: r.a, date: addDays(r.a.date, to.dayOffset) }));
  const dates = [...rows.map((r) => r.a.date), ...moves.map((m) => m.date)].sort();
  for (const id of new Set([from.a.employeeId, employeeId]))
    await openAbsencePeriod(dbx, ctx, id, from.est, { from: dates[0]!, to: dates[dates.length - 1]! });
  await assertUnderContract(
    ctx,
    employeeId,
    moves
      .map((m) => m.date)
      .sort()
      .at(-1)!,
    dbx,
  );
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `absences:${employeeId}`);
    if (!to.copy) await tx.delete(schema.planningAbsences).where(inArray(schema.planningAbsences.id, list));
    const replaced: PostedAbsence[] = [];
    for (const m of moves) {
      const gone = await tx
        .delete(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.employeeId, employeeId),
            eq(schema.planningAbsences.date, m.date),
            m.old.part === "journee"
              ? undefined
              : or(eq(schema.planningAbsences.part, m.old.part), eq(schema.planningAbsences.part, "journee")),
          ),
        )
        .returning({
          date: schema.planningAbsences.date,
          kind: schema.planningAbsences.kind,
          part: schema.planningAbsences.part,
          note: schema.planningAbsences.note,
          createdBy: schema.planningAbsences.createdBy,
        });
      const others = gone.filter((g) => blocksLeave(g.kind, m.old.kind)).flatMap((g) => otherHalf(g, m.old.part));
      if (others.length)
        await tx
          .insert(schema.planningAbsences)
          .values(others.map((h) => ({ ...h, organizationId: ctx.organizationId, employeeId })));
      for (const { date, kind, part } of gone)
        replaced.push(...(others.length ? replacedParts([{ date, kind, part }], m.old.part) : [{ date, kind, part }]));
    }
    await tx.insert(schema.planningAbsences).values(
      moves.map((m) => ({
        organizationId: ctx.organizationId,
        employeeId,
        date: m.date,
        kind: m.old.kind,
        part: m.old.part,
        note: m.old.note,
        createdBy: ctx.userId,
      })),
    );
    for (const id of new Set([from.a.employeeId, employeeId])) await markAbsenceChanged(tx, ctx, id, from.est, dates);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: to.copy ? "absence.copy" : "absence.move",
      entityType: "employee",
      entityId: employeeId,
      before: rows.map((r) => r.a),
      after: {
        employeeId,
        dates: moves.map((m) => m.date),
        kind: from.a.kind,
        ...(replaced.length ? { replaced } : {}),
      },
    });
    if (!to.copy)
      await tellLeaveRemoved(
        tx,
        ctx,
        from.a.employeeId,
        rows.map((r) => r.a.date),
      );
    await tellLeaveRestored(
      tx,
      ctx,
      employeeId,
      moves.map((m) => m.date),
    );
    const left = to.copy ? [] : rows.map((r) => r.a.date),
      arrived = moves.map((m) => m.date);
    if (target) await tellPastAbsence(tx, ctx, from.a.employeeId, left);
    await tellPastAbsence(tx, ctx, employeeId, target ? arrived : [...left, ...arrived]);
    return { moved: moves.length, replaced };
  });
}
