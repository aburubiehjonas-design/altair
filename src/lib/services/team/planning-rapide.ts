import { or, inArray, and, sql, eq, asc, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { mondayOf, TIME_RE, isShiftColor, span, toMinutes, addDays } from "@/lib/team/planning";
import { buildSessions, type ClockKind, parisHHMM, workedMinutes as clockWorkedMinutes } from "@/lib/team/clock";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isUuid, isoDate, PlanningError, time } from "@/lib/services/team/planning-commun";
import {
  assertEncoreVu,
  sameVersion,
  openPeriod,
  markChanged,
  loadShift,
  type ShiftInput,
} from "@/lib/services/team/planning-shifts-commun";
import { createShift, updateShift } from "@/lib/services/team/planning";

/* ───────────── Planning rapide : suppression en masse, glisser-déposer, shifts prédéfinis ───────────── */

/**
 * Supprime en une fois les shifts de plusieurs salariés (et/ou à pourvoir) sur les jours choisis d'une semaine.
 * Les shifts validés sont supprimés aussi (v0.242) ; le journal garde leur détail et leur nombre.
 */
export async function deleteShifts(
  ctx: AccessContext,
  establishmentId: string,
  input: { employeeIds: string[]; dates: string[]; includeUnassigned?: boolean; team?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const ids = [...new Set(input.employeeIds)].filter(isUuid);
  const dates = [...new Set(input.dates)].map((d) => isoDate.parse(d));
  if (!dates.length) throw new PlanningError("Choisissez au moins un jour.");
  if (!ids.length && !input.includeUnassigned)
    throw new PlanningError("Choisissez au moins un salarié ou les shifts à pourvoir.");
  if (dates.length > 31) throw new PlanningError("31 jours au maximum en une fois.");
  const sorted = [...dates].sort();
  await openPeriod(dbx, ctx, establishmentId, { from: sorted[0]!, to: sorted[sorted.length - 1]! });
  const who = or(
    ids.length ? inArray(schema.shifts.employeeId, ids) : undefined,
    input.includeUnassigned
      ? and(sql`${schema.shifts.employeeId} is null`, input.team ? eq(schema.shifts.team, input.team) : undefined)
      : undefined,
  );
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          inArray(schema.shifts.date, dates),
          who,
        ),
      );
    const del = rows;
    const validated = del.filter((x) => x.validatedAt).length;
    if (del.length)
      await tx.delete(schema.shifts).where(
        inArray(
          schema.shifts.id,
          del.map((x) => x.id),
        ),
      );
    for (const m of new Set(del.map((x) => mondayOf(x.date)))) await markChanged(tx, ctx, establishmentId, m);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.bulk_delete",
      entityType: "establishment",
      entityId: establishmentId,
      before: del,
      after: { deleted: del.length, deletedValidated: validated, employees: ids.length, dates },
    });
    return { deleted: del.length, deletedValidated: validated };
  });
}

/** Supprime en une fois les shifts cochés sur la grille (200 au plus), validés compris (journalisés). */
export async function deleteShiftsById(
  ctx: AccessContext,
  ids: string[],
  dbx: DB = defaultDb,
  /** Chaque shift tel que l'écran le montrait : si l'un d'eux a changé, aucun n'est supprimé (tour 171). */
  vus: Readonly<Record<string, string>> = {},
) {
  assertPermission(ctx, "team.manage");
  const list = [...new Set(ids)].filter(isUuid);
  if (!list.length) throw new PlanningError("Cochez au moins un shift.");
  if (list.length > 200) throw new PlanningError("200 shifts au maximum en une fois.");
  const rows = await dbx
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.organizationId, ctx.organizationId), inArray(schema.shifts.id, list)));
  // Déjà supprimés par un collègue, ou par ce même geste avant une coupure de réseau : les autres partent quand même.
  if (!rows.length) throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  for (const est of new Set(rows.map((r) => r.establishmentId))) await requireEstablishment(ctx, est, dbx);
  for (const r of rows) assertEncoreVu(vus[r.id], r);
  const del = rows;
  const validated = del.filter((x) => x.validatedAt).length;
  for (const est of new Set(del.map((r) => r.establishmentId))) {
    const ds = del
      .filter((r) => r.establishmentId === est)
      .map((r) => r.date)
      .sort();
    await openPeriod(dbx, ctx, est, { from: ds[0]!, to: ds[ds.length - 1]! });
  }
  return dbx.transaction(async (tx) => {
    const gone = await tx
      .delete(schema.shifts)
      .where(or(...del.map((x) => and(eq(schema.shifts.id, x.id), sameVersion(x)))))
      .returning({ id: schema.shifts.id });
    // Changé pendant la suppression : tout revient, rien n'est supprimé à moitié.
    if (gone.length !== del.length)
      throw new PlanningError(
        "Un de ces shifts vient d'être modifié : rien n'est supprimé. Vérifiez, puis recommencez.",
        {
          code: "conflit",
        },
      );
    for (const k of new Set(del.map((x) => `${x.establishmentId}|${mondayOf(x.date)}`))) {
      const [e, m] = k.split("|") as [string, string];
      await markChanged(tx, ctx, e, m);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.bulk_delete",
      entityType: "shift",
      entityId: del[0]?.id ?? list[0]!,
      before: del,
      after: { deleted: del.length, deletedValidated: validated },
    });
    return { deleted: del.length, deletedValidated: validated, ids: del.map((x) => x.id) };
  });
}

/**
 * « Annuler la copie » : retire les shifts que la copie a créés et que personne n'a touchés depuis. Un shift corrigé, attribué ou
 * validé après la copie est gardé (contre-audit du 30/12/2026) : l'annulation l'effaçait sans le dire.
 */
export async function undoCopiedShifts(ctx: AccessContext, ids: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const S = schema.shifts;
  const list = [...new Set(ids)].filter(isUuid);
  let retires = 0;
  let gardes = 0;
  for (let i = 0; i < list.length; i += 200) {
    const rows = await dbx
      .select({ id: S.id, updatedAt: S.updatedAt, validatedAt: S.validatedAt })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.id, list.slice(i, i + 200))));
    // Un shift copié naît sans date de modification.
    const intacts = rows.filter((x) => !x.updatedAt && !x.validatedAt).map((x) => x.id);
    gardes += rows.length - intacts.length;
    if (intacts.length) retires += (await deleteShiftsById(ctx, intacts, dbx)).deleted;
  }
  return { retires, gardes };
}

/**
 * Glisser-déposer : déplace (ou copie) un shift vers un autre salarié, une autre équipe, un autre jour, ou de nouveaux horaires.
 * Mêmes contrôles qu'une modification ; un shift validé bouge aussi (ses heures réelles suivent).
 */
export async function moveShift(
  ctx: AccessContext,
  id: string,
  to: {
    employeeId?: string | null;
    team?: string | null;
    date?: string;
    startTime?: string;
    endTime?: string;
    copy?: boolean;
  },
  dbx: DB = defaultDb,
  /** Le shift tel que l'écran le montrait : le geste d'un collègue n'est pas effacé (tour 171). */
  vu?: string | null,
) {
  assertPermission(ctx, "team.manage");
  // Une copie lit le shift d'origine sans le modifier : elle peut partir d'un mois clos (la cible est contrôlée à la création).
  const s = await loadShift(ctx, id, dbx, { write: !to.copy });
  const employeeId = to.employeeId === undefined ? s.employeeId : to.employeeId;
  const input: ShiftInput = {
    establishmentId: s.establishmentId,
    employeeId,
    team: employeeId ? null : (to.team ?? s.team),
    date: to.date ?? s.date,
    startTime: to.startTime ?? s.startTime,
    endTime: to.endTime ?? s.endTime,
    breakMinutes: s.breakMinutes,
    tag: s.tag,
    note: s.note,
    color: s.color,
  };
  // Copie : les repas prévus suivent, comme dans la copie d'une semaine (C02-082).
  return to.copy ? createShift(ctx, { ...input, meals: s.meals }, dbx) : updateShift(ctx, id, input, dbx, vu);
}

export const templateSchema = z
  .object({
    establishmentId: z.string().uuid(),
    name: z.string().trim().min(1, "Nom obligatoire").max(40),
    team: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    startTime: time,
    endTime: time,
    /** Coupure (v0.273) : reprise et fin, toutes deux ou aucune. */
    resumeStart: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
    resumeEnd: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
    breakMinutes: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
      .refine((v) => Number.isInteger(v) && v >= 0 && v <= 240, "Pause entre 0 et 240 minutes"),
    tag: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    color: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || isShiftColor(v), "Couleur inconnue"),
    /** Repas sur place compris (v0.318), de 0 à 3. */
    meals: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
      .refine((v) => Number.isInteger(v) && v >= 0 && v <= 3, "Repas : de 0 à 3"),
  })
  .superRefine((s, ctx) => {
    if (s.startTime === s.endTime)
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "La fin doit différer du début" });
    else if (s.breakMinutes >= span(s).end - span(s).start)
      ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: "La pause dépasse la durée du shift" });
    if (!!s.resumeStart !== !!s.resumeEnd)
      ctx.addIssue({
        code: "custom",
        path: [s.resumeStart ? "resumeEnd" : "resumeStart"],
        message: "Coupure : indiquez la reprise et la fin",
      });
    else if (s.resumeStart && s.resumeEnd) {
      const a = span(s);
      if (a.end > 1440)
        ctx.addIssue({
          code: "custom",
          path: ["endTime"],
          message: "Avec une coupure, le premier service finit avant minuit",
        });
      else if (toMinutes(s.resumeStart) <= a.end)
        ctx.addIssue({
          code: "custom",
          path: ["resumeStart"],
          message: "La reprise doit être après la fin du premier service",
        });
      else if (s.resumeStart === s.resumeEnd)
        ctx.addIssue({ code: "custom", path: ["resumeEnd"], message: "La fin doit différer de la reprise" });
    }
  });
export type TemplateInput = z.input<typeof templateSchema>;

export async function listShiftTemplates(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(schema.shiftTemplates)
    .where(
      and(
        eq(schema.shiftTemplates.organizationId, ctx.organizationId),
        eq(schema.shiftTemplates.establishmentId, establishmentId),
      ),
    )
    .orderBy(
      asc(schema.shiftTemplates.position),
      asc(schema.shiftTemplates.startTime),
      asc(schema.shiftTemplates.name),
    );
}

async function loadTemplate(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PlanningError("Shift prédéfini introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.shiftTemplates)
    .where(and(eq(schema.shiftTemplates.id, id), eq(schema.shiftTemplates.organizationId, ctx.organizationId)));
  if (!t) throw new PlanningError("Shift prédéfini introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

export async function saveShiftTemplate(
  ctx: AccessContext,
  id: string | null,
  input: TemplateInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const d = templateSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadTemplate(ctx, id, tx);
      if (before.establishmentId !== d.establishmentId)
        throw new PlanningError("Shift prédéfini introuvable.", { code: "introuvable" });
      const [row] = await tx.update(schema.shiftTemplates).set(d).where(eq(schema.shiftTemplates.id, id)).returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "shift_template.update",
        entityType: "shift_template",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const saisie = { ...d, organizationId: ctx.organizationId, createdBy: ctx.userId };
    const deja = await dejaSaisi(tx, schema.shiftTemplates, `shift-predefini:${d.establishmentId}`, saisie);
    if (deja) return deja;
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.shiftTemplates)
      .where(eq(schema.shiftTemplates.establishmentId, d.establishmentId));
    if ((n?.n ?? 0) >= 40) throw new PlanningError("40 shifts prédéfinis au maximum par établissement.");
    const [row] = await tx
      .insert(schema.shiftTemplates)
      .values({ ...saisie, position: n?.n ?? 0 })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift_template.create",
      entityType: "shift_template",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function deleteShiftTemplate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadTemplate(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.shiftTemplates).where(eq(schema.shiftTemplates.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift_template.delete",
      entityType: "shift_template",
      entityId: id,
      before,
    });
  });
}

/** Pose un shift prédéfini pour un salarié (ou à pourvoir dans une équipe) un jour donné. */
export async function addShiftFromTemplate(
  ctx: AccessContext,
  templateId: string,
  target: { employeeId?: string | null; team?: string | null; date: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const t = await loadTemplate(ctx, templateId, dbx);
  const base = {
    establishmentId: t.establishmentId,
    employeeId: target.employeeId ?? null,
    team: target.employeeId ? null : (target.team ?? t.team),
    date: target.date,
    tag: t.tag ?? t.name,
    color: t.color,
  };
  const first = { ...base, startTime: t.startTime, endTime: t.endTime, breakMinutes: t.breakMinutes, meals: t.meals };
  if (!t.resumeStart || !t.resumeEnd) {
    const s = await createShift(ctx, first, dbx);
    return { ...s, ids: [s.id] };
  }
  const [a, b] = await createSplitShift(ctx, first, { startTime: t.resumeStart, endTime: t.resumeEnd }, dbx);
  return { ...a, ids: [a.id, b.id] };
}

/**
 * Shift en coupure (v0.273) : premier service puis reprise le même jour, posés comme deux shifts, créés ensemble ou pas
 * du tout. La pause et les repas restent sur le premier service.
 */
export async function createSplitShift(
  ctx: AccessContext,
  first: ShiftInput,
  resume: { startTime: string; endTime: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!TIME_RE.test(resume.startTime) || !TIME_RE.test(resume.endTime) || resume.startTime === resume.endTime)
    throw new PlanningError("Coupure : indiquez la reprise et la fin.");
  if (toMinutes(resume.startTime) <= span({ startTime: String(first.startTime), endTime: String(first.endTime) }).end)
    throw new PlanningError("La reprise doit être après la fin du premier service.");
  return dbx.transaction(async (tx) => {
    const a = await createShift(ctx, first, tx);
    const b = await createShift(
      ctx,
      { ...first, startTime: resume.startTime, endTime: resume.endTime, breakMinutes: 0, meals: "0" },
      tx,
    );
    return [a, b] as const;
  });
}

/**
 * Suggestions automatiques : les horaires les plus posés ces 8 dernières semaines (au moins 3 fois) qui ne sont pas encore
 * des shifts prédéfinis. Rien n'est créé sans un clic.
 */
export async function suggestShiftTemplates(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const S = schema.shifts;
  const rows = await dbx
    .select({
      team: S.team,
      startTime: S.startTime,
      endTime: S.endTime,
      breakMinutes: S.breakMinutes,
      tag: sql<string | null>`min(${S.tag})`,
      n: sql<number>`count(*)::int`,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, addDays(isoDate.parse(today), -56)),
      ),
    )
    .groupBy(S.team, S.startTime, S.endTime, S.breakMinutes)
    .having(sql`count(*) >= 3`)
    .orderBy(sql`count(*) desc`)
    .limit(12);
  const existing = await listShiftTemplates(ctx, establishmentId, dbx);
  return rows
    .filter(
      (r) =>
        !existing.some(
          (t) =>
            t.startTime === r.startTime &&
            t.endTime === r.endTime &&
            t.breakMinutes === r.breakMinutes &&
            (t.team ?? r.team) === r.team,
        ),
    )
    .slice(0, 6);
}

/* ───────────── Heures pointées réelles sous le planning (responsables seulement) ───────────── */

/**
 * Horaires réellement pointés par salarié et par jour de la semaine (« 10:02–15:10 »), pour les rôles qui voient la pointeuse.
 * null si le rôle n'a pas `clock.view` : l'appelant n'affiche alors rien.
 */
export async function clockedTimesForWeek(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  dbx: DB = defaultDb,
) {
  if (!hasPermission(ctx, "clock.view")) return null;
  await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(isoDate.parse(monday)),
    to = addDays(from, 6);
  const ev = await dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        gte(schema.clockEvents.day, from),
        lte(schema.clockEvents.day, to),
        eq(schema.clockEvents.status, "ok"),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const out = new Map<string, { label: string; minutes: number | null; open: boolean }>();
  const keys = new Set(ev.map((e) => `${e.employeeId}|${e.day}`));
  for (const k of keys) {
    const [emp, day] = k.split("|") as [string, string];
    const { sessions } = buildSessions(
      ev.filter((e) => e.employeeId === emp && e.day === day).map((e) => ({ kind: e.kind as ClockKind, at: e.at })),
    );
    if (!sessions.length) continue;
    out.set(k, {
      label: sessions.map((x) => `${parisHHMM(x.start)}–${x.end ? parisHHMM(x.end) : "…"}`).join(", "),
      minutes: clockWorkedMinutes(sessions),
      open: sessions.some((x) => !x.end),
    });
  }
  return out;
}
