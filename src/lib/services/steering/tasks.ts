/**
 * Tâches planifiées (lot 5, étape 4) : tâches récurrentes par établissement (jour, jours de la semaine, mois, une fois),
 * heure limite facultative, personne désignée facultative. L'équipe coche « Fait » sur téléphone ; l'heure et l'auteur
 * sont posés par le serveur, une tâche cochée ne se modifie pas et s'annule avec un motif.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as TaskError } from "@/lib/haccp/errors";
import {
  TASK_CATEGORIES,
  TASK_FREQUENCIES,
  isLate,
  parisTime,
  taskOccursOn,
  type TaskCategory,
  type TaskFrequency,
} from "@/lib/ops/rules";
import type { Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";
import { isCalendarDay } from "@/lib/format/date-heure";

export { TaskError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide")
  .refine(isCalendarDay, "Date invalide");

export const taskSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    title: z.string().trim().min(1, "Intitulé obligatoire").max(120),
    instructions: optText(2000),
    category: z.enum(TASK_CATEGORIES.map((c) => c.code) as [TaskCategory, ...TaskCategory[]]).default("autre"),
    frequency: z.enum(TASK_FREQUENCIES.map((f) => f.code) as [TaskFrequency, ...TaskFrequency[]], {
      message: "Fréquence invalide",
    }),
    weekdays: z.array(z.coerce.number().int().min(1).max(7)).max(7).default([]),
    monthDay: z.coerce
      .number()
      .int()
      .min(1, "Jour du mois : 1 à 31")
      .max(31, "Jour du mois : 1 à 31")
      .optional()
      .nullable(),
    onceDate: isoDate
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    dueTime: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Heure invalide (HH:MM)"),
    assigneeUserId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Personne invalide"),
    /** v0.127 : équipe du planning (attribution automatique à qui travaille ce jour-là) et photo de preuve exigée. */
    team: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    photoRequired: z.boolean().default(false),
  })
  .superRefine((v, c) => {
    if (v.frequency === "weekly" && !v.weekdays.length)
      c.addIssue({ code: "custom", message: "Choisissez au moins un jour de la semaine." });
    if (v.frequency === "monthly" && !v.monthDay) c.addIssue({ code: "custom", message: "Indiquez le jour du mois." });
    if (v.frequency === "once" && !v.onceDate) c.addIssue({ code: "custom", message: "Indiquez la date." });
  });
export type TaskInput = z.input<typeof taskSchema>;

async function loadTask(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new TaskError("Tâche introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.taskDefinitions)
    .where(and(eq(schema.taskDefinitions.id, id), eq(schema.taskDefinitions.organizationId, ctx.organizationId)));
  if (!t) throw new TaskError("Tâche introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

/** Personnes qui ont accès à l'établissement (pour désigner une tâche). */
export async function assignableUsers(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.manage");
  return dbx
    .select({ id: schema.users.id, name: schema.users.displayName })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.organizationId, ctx.organizationId))
    .orderBy(asc(schema.users.displayName));
}

export async function saveTask(
  ctx: AccessContext,
  id: string | null,
  input: TaskInput,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "tasks.manage");
  const d = taskSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.assigneeUserId) {
    const [m] = await dbx
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(
        and(eq(schema.memberships.userId, d.assigneeUserId), eq(schema.memberships.organizationId, ctx.organizationId)),
      );
    if (!m) throw new TaskError("Personne introuvable.", { code: "introuvable" });
  }
  const values = {
    title: d.title,
    instructions: d.instructions,
    category: d.category,
    frequency: d.frequency,
    weekdays: d.frequency === "weekly" ? [...new Set(d.weekdays)].sort() : null,
    monthDay: d.frequency === "monthly" ? (d.monthDay ?? null) : null,
    onceDate: d.frequency === "once" ? d.onceDate : null,
    dueTime: d.dueTime,
    assigneeUserId: d.assigneeUserId,
    // Une personne désignée prime : l'équipe ne sert qu'à l'attribution automatique.
    team: d.assigneeUserId ? null : d.team,
    photoRequired: d.photoRequired,
  };
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadTask(ctx, id, tx);
      if (before.establishmentId !== d.establishmentId) throw new TaskError("Une tâche ne change pas d'établissement.");
      const [row] = await tx
        .update(schema.taskDefinitions)
        .set(values)
        .where(eq(schema.taskDefinitions.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "task.update",
        entityType: "task_definition",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const [row] = await tx
      .insert(schema.taskDefinitions)
      .values({
        ...values,
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        startsOn: parisDay(now),
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "task.create",
      entityType: "task_definition",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function setTaskArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.manage");
  const t = await loadTask(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.taskDefinitions)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.taskDefinitions.id, t.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "task.archive" : "task.restore",
      entityType: "task_definition",
      entityId: t.id,
    });
  });
}

export async function listTasks(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "tasks.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.taskDefinitions;
  return dbx
    .select({ task: t, assignee: schema.users.displayName })
    .from(t)
    .leftJoin(schema.users, eq(schema.users.id, t.assigneeUserId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        opts.includeArchived ? undefined : isNull(t.archivedAt),
      ),
    )
    .orderBy(sql`${t.dueTime} NULLS LAST`, asc(t.title));
}

/** Tâches prévues un jour donné, avec leur état (faite, en retard, à faire). */
export async function dayTasks(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  day?: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "tasks.view");
  const today = parisDay(now);
  const iso = day ?? today;
  const all = await listTasks(ctx, establishmentId, {}, dbx);
  const due = all.filter(({ task }) => taskOccursOn({ ...task, weekdays: task.weekdays ?? null }, iso));
  const ids = due.map((d) => d.task.id);
  const tc = schema.taskCompletions;
  const done = ids.length
    ? await dbx
        .select({
          c: { id: tc.id, taskId: tc.taskId, doneAt: tc.doneAt, comment: tc.comment },
          hasPhoto: sql<boolean>`${tc.photo} IS NOT NULL`,
          by: schema.users.displayName,
        })
        .from(schema.taskCompletions)
        .innerJoin(schema.users, eq(schema.users.id, schema.taskCompletions.doneBy))
        .where(
          and(
            inArray(schema.taskCompletions.taskId, ids),
            eq(schema.taskCompletions.occurrence, iso),
            isNull(schema.taskCompletions.cancelledAt),
          ),
        )
    : [];
  const byTask = new Map(done.map((d) => [d.c.taskId, d]));
  const nowTime = parisTime(now);
  const tasks = due.map(({ task, assignee }) => {
    const c = byTask.get(task.id);
    const late = !c && (iso < today || (iso === today && isLate(task.dueTime, nowTime)));
    return {
      task,
      assignee,
      completion: c ? { id: c.c.id, doneAt: c.c.doneAt, by: c.by, comment: c.c.comment, hasPhoto: c.hasPhoto } : null,
      late,
      mine: task.assigneeUserId === ctx.userId,
    };
  });
  return { day: iso, tasks, done: tasks.filter((t) => t.completion).length, late: tasks.filter((t) => t.late).length };
}

/** Coche une tâche pour aujourd'hui (jamais pour un autre jour : pas d'antidatage). */
export async function completeTask(
  ctx: AccessContext,
  input: { taskId: string; comment?: string | null; photo?: Uint8Array | null },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "tasks.do");
  const t = await loadTask(ctx, input.taskId, dbx);
  if (t.archivedAt) throw new TaskError("Cette tâche est archivée.");
  const day = parisDay(now);
  if (!taskOccursOn({ ...t, weekdays: t.weekdays ?? null }, day))
    throw new TaskError("Cette tâche n'est pas prévue aujourd'hui.");
  const comment = input.comment?.trim().slice(0, 500) || null;
  const p = proofPhoto(input.photo);
  if (t.photoRequired && !p) throw new TaskError(`« ${t.title} » : photo de preuve obligatoire.`);
  try {
    return await dbx.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.taskCompletions)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: t.establishmentId,
          taskId: t.id,
          occurrence: day,
          doneAt: now,
          doneBy: ctx.userId,
          comment,
          photo: p?.data ?? null,
          photoMime: p?.mime ?? null,
        })
        .returning({
          id: schema.taskCompletions.id,
          taskId: schema.taskCompletions.taskId,
          occurrence: schema.taskCompletions.occurrence,
          doneAt: schema.taskCompletions.doneAt,
        });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "task.complete",
        entityType: "task_completion",
        entityId: row!.id,
        after: { ...row, comment, photo: !!p },
      });
      return row!;
    });
  } catch (e) {
    if (String((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23505")
      throw new TaskError("Cette tâche est déjà cochée aujourd'hui.");
    throw e;
  }
}

export async function cancelCompletion(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.manage");
  const why = reason.trim();
  if (why.length < 3) throw new TaskError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new TaskError("Enregistrement introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(schema.taskCompletions)
    .where(and(eq(schema.taskCompletions.id, id), eq(schema.taskCompletions.organizationId, ctx.organizationId)));
  if (!c) throw new TaskError("Enregistrement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, c.establishmentId, dbx);
  if (c.cancelledAt) throw new TaskError("Déjà annulé.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.taskCompletions)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(eq(schema.taskCompletions.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "task_completion.cancel",
      entityType: "task_completion",
      entityId: id,
      after: { cancelReason: why },
    });
  });
}

export async function listCompletions(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "tasks.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = schema.taskCompletions;
  const cols = {
    id: c.id,
    organizationId: c.organizationId,
    establishmentId: c.establishmentId,
    taskId: c.taskId,
    occurrence: c.occurrence,
    doneAt: c.doneAt,
    doneBy: c.doneBy,
    comment: c.comment,
    cancelledAt: c.cancelledAt,
    cancelledBy: c.cancelledBy,
    cancelReason: c.cancelReason,
    createdAt: c.createdAt,
  };
  return dbx
    .select({
      c: cols,
      hasPhoto: sql<boolean>`${c.photo} IS NOT NULL`,
      title: schema.taskDefinitions.title,
      dueTime: schema.taskDefinitions.dueTime,
      by: schema.users.displayName,
    })
    .from(c)
    .innerJoin(schema.taskDefinitions, eq(schema.taskDefinitions.id, c.taskId))
    .innerJoin(schema.users, eq(schema.users.id, c.doneBy))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        eq(c.establishmentId, establishmentId),
        sql`${c.occurrence} BETWEEN ${period.from}::date AND ${period.to}::date`,
      ),
    )
    .orderBy(desc(c.doneAt))
    .limit(2000);
}

/** Taux de réalisation sur les N derniers jours (jours passés complets + aujourd'hui), à partir des règles de chaque tâche. */
export async function taskStats(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  days = 7,
  dbx: DB = defaultDb,
) {
  const today = await dayTasks(ctx, establishmentId, now, undefined, dbx);
  const all = await listTasks(ctx, establishmentId, {}, dbx);
  const from = parisDay(new Date(now.getTime() - (days - 1) * 86_400_000));
  const comps = await listCompletions(ctx, establishmentId, { from, to: today.day }, dbx);
  const doneKeys = new Set(comps.filter((x) => !x.c.cancelledAt).map((x) => `${x.c.taskId}|${x.c.occurrence}`));
  let expected = 0,
    done = 0;
  for (let i = 0; i < days; i++) {
    const iso = parisDay(new Date(now.getTime() - i * 86_400_000));
    for (const { task } of all)
      if (taskOccursOn({ ...task, weekdays: task.weekdays ?? null }, iso)) {
        expected++;
        if (doneKeys.has(`${task.id}|${iso}`)) done++;
      }
  }
  return {
    today: {
      total: today.tasks.length,
      done: today.done,
      late: today.late,
      lateTitles: today.tasks.filter((t) => t.late).map((t) => t.task.title),
    },
    week: { expected, done },
    tasks: all.length,
  };
}

export async function readTaskPhoto(ctx: AccessContext, completionId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.view");
  if (!isUuid(completionId)) throw new TaskError("Photo introuvable.", { code: "introuvable" });
  const c = schema.taskCompletions;
  const [r] = await dbx
    .select({ establishmentId: c.establishmentId, photo: c.photo, mime: c.photoMime })
    .from(c)
    .where(and(eq(c.id, completionId), eq(c.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new TaskError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}
