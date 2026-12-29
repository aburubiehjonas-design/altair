import { derniersPassages } from "@/lib/db/dernier-passage";
import { reglagesJour } from "@/lib/services/haccp/reglages-jour";
import { serviceDayIs } from "@/lib/db/service-day";
import { and, eq, sql, inArray, isNull, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  CLEANING_FREQUENCIES,
  type CleaningFrequency,
  SERVICE_SPLIT,
  cleaningDueNow,
  eveningPassDue,
  checklistDue,
} from "@/lib/haccp/rules";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { cleaningDueBy, dueBeforeCreation } from "@/lib/haccp/now";
import { eveningServiceOn } from "@/lib/services/haccp/evening-service";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { optText, type Tx, isUuid } from "@/lib/services/haccp/haccp-routines-commun";

/* ──────────────── Plan de nettoyage ──────────────── */

export const zoneSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom de la zone obligatoire").max(80),
});
export const cleaningTaskSchema = z.object({
  zoneId: z.string().uuid("Zone obligatoire"),
  name: z.string().trim().min(1, "Poste à nettoyer obligatoire").max(120),
  frequency: z.enum(CLEANING_FREQUENCIES.map((f) => f.code) as [CleaningFrequency, ...CleaningFrequency[]], {
    message: "Fréquence invalide",
  }),
  method: optText(300),
  dueBy: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      "Heure limite incomplète : écrivez-la comme 14:30.",
    ),
});

/** Plan d'un restaurant changé par une personne à la fois : places jamais mélangées, aucun blocage entre deux gestes (C12-365). */
const planTenu = (tx: Tx, establishmentId: string) => unSeulGeste(tx, `plan-nettoyage:${establishmentId}`);

async function loadZone(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new HaccpError("Zone introuvable.", { code: "introuvable" });
  const [z0] = await dbx
    .select()
    .from(schema.cleaningZones)
    .where(and(eq(schema.cleaningZones.id, id), eq(schema.cleaningZones.organizationId, ctx.organizationId)));
  if (!z0) throw new HaccpError("Zone introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, z0.establishmentId, dbx as DB);
  return z0;
}

/** Retirée par un collègue pendant que la page restait ouverte : la modification disait « enregistré » sans effet (C01-397). */
const ZONE_RETIREE = "Cette zone a été retirée du plan : réactivez-la avant de la modifier.";

export async function saveZone(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof zoneSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = zoneSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadZone(ctx, id, tx);
      if (before.archivedAt) throw new HaccpError(ZONE_RETIREE);
      const [row] = await tx
        .update(schema.cleaningZones)
        .set({ name: data.name })
        .where(eq(schema.cleaningZones.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "cleaning_zone.update",
        entityType: "cleaning_zone",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${schema.cleaningZones.position}), 0)` })
      .from(schema.cleaningZones)
      .where(eq(schema.cleaningZones.establishmentId, data.establishmentId))) as [{ max: number }];
    const [row] = await tx
      .insert(schema.cleaningZones)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        name: data.name,
        position: Number(max) + 1,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cleaning_zone.create",
      entityType: "cleaning_zone",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function saveCleaningTask(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof cleaningTaskSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = cleaningTaskSchema.parse(input);
  const zone = await loadZone(ctx, data.zoneId, dbx);
  if (zone.archivedAt) throw new HaccpError(ZONE_RETIREE);
  const values = {
    zoneId: data.zoneId,
    name: data.name,
    frequency: data.frequency,
    method: data.method,
    dueBy: data.dueBy,
  };
  return dbx.transaction(async (tx) => {
    if (id) {
      if (!isUuid(id)) throw new HaccpError("Poste introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select()
        .from(schema.cleaningTasks)
        .where(and(eq(schema.cleaningTasks.id, id), eq(schema.cleaningTasks.organizationId, ctx.organizationId)));
      if (!before) throw new HaccpError("Poste introuvable.", { code: "introuvable" });
      if (before.archivedAt) throw new HaccpError("Ce poste a été retiré du plan : réactivez-le avant de le modifier.");
      const oldZone = await loadZone(ctx, before.zoneId, tx);
      if (oldZone.establishmentId !== zone.establishmentId)
        throw new HaccpError("Un poste reste dans son établissement.");
      const [row] = await tx
        .update(schema.cleaningTasks)
        .set(values)
        .where(eq(schema.cleaningTasks.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "cleaning_task.update",
        entityType: "cleaning_task",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${schema.cleaningTasks.position}), 0)` })
      .from(schema.cleaningTasks)
      .where(eq(schema.cleaningTasks.zoneId, data.zoneId))) as [{ max: number }];
    const [row] = await tx
      .insert(schema.cleaningTasks)
      .values({ ...values, organizationId: ctx.organizationId, position: Number(max) + 1 })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cleaning_task.create",
      entityType: "cleaning_task",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function archiveCleaning(
  ctx: AccessContext,
  kind: "zone" | "task",
  id: string,
  archived: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  if (kind === "zone") {
    const before = await loadZone(ctx, id, dbx);
    // C01-402 : déjà fait par un collègue. Une seconde date de retrait empêchait la zone de revenir avec ses postes.
    if (!!before.archivedAt === archived) return;
    if (!archived)
      await refuserHomonyme(
        ctx,
        { quoi: "zone", establishmentId: before.establishmentId, name: before.name },
        dbx,
        true,
      );
    await dbx.transaction(async (tx) => {
      await planTenu(tx, before.establishmentId);
      const [row] = await tx
        .update(schema.cleaningZones)
        .set({ archivedAt: archived ? new Date() : null })
        .where(eq(schema.cleaningZones.id, id))
        .returning();
      // C01-170 : « Supprimer » une zone retire ses postes au même instant. La réactiver les rend, sinon elle revenait vide ;
      // un poste retiré avant, à part, le reste.
      const tasks =
        !archived && before.archivedAt
          ? await tx
              .update(schema.cleaningTasks)
              .set({ archivedAt: null })
              .where(and(eq(schema.cleaningTasks.zoneId, id), eq(schema.cleaningTasks.archivedAt, before.archivedAt)))
              .returning({ id: schema.cleaningTasks.id })
          : [];
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: archived ? "cleaning_zone.archive" : "cleaning_zone.restore",
        entityType: "cleaning_zone",
        entityId: id,
        before,
        after: tasks.length ? { ...row, tasks: tasks.map((t) => t.id) } : row,
      });
    });
    return;
  }
  if (!isUuid(id)) throw new HaccpError("Poste introuvable.", { code: "introuvable" });
  const [before] = await dbx
    .select()
    .from(schema.cleaningTasks)
    .where(and(eq(schema.cleaningTasks.id, id), eq(schema.cleaningTasks.organizationId, ctx.organizationId)));
  if (!before) throw new HaccpError("Poste introuvable.", { code: "introuvable" });
  await loadZone(ctx, before.zoneId, dbx);
  if (!!before.archivedAt === archived) return;
  if (!archived) await refuserHomonyme(ctx, { quoi: "poste", ...before }, dbx, true);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.cleaningTasks)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.cleaningTasks.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "cleaning_task.archive" : "cleaning_task.restore",
      entityType: "cleaning_task",
      entityId: id,
      before,
      after: row,
    });
  });
}

async function loadTask(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new HaccpError("Poste introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.cleaningTasks)
    .where(and(eq(schema.cleaningTasks.id, id), eq(schema.cleaningTasks.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Poste introuvable.", { code: "introuvable" });
  return { task: t, zone: await loadZone(ctx, t.zoneId, dbx) };
}

/**
 * Supprimer une zone ou un poste du plan de nettoyage (demande du porteur, v0.201) : un poste sans aucun passage est
 * effacé ; un poste déjà nettoyé est retiré (archivé), ses passages restent au registre. Une zone est effacée avec ses
 * postes vides, ou retirée si l'un d'eux a un historique.
 */
export async function deleteCleaning(
  ctx: AccessContext,
  kind: "zone" | "task",
  id: string,
  dbx: DB = defaultDb,
): Promise<"deleted" | "archived"> {
  assertPermission(ctx, "haccp.manage");
  const { id: zoneId, establishmentId } =
    kind === "zone" ? await loadZone(ctx, id, dbx) : (await loadTask(ctx, id, dbx)).zone;
  return dbx.transaction(async (tx) => {
    await planTenu(tx, establishmentId);
    const t = schema.cleaningTasks,
      r = schema.cleaningRecords;
    const tasks = await tx
      .select()
      .from(t)
      .where(kind === "zone" ? eq(t.zoneId, zoneId) : eq(t.id, id));
    const used = tasks.length
      ? new Set(
          (
            await tx
              .selectDistinct({ id: r.taskId })
              .from(r)
              .where(
                inArray(
                  r.taskId,
                  tasks.map((x) => x.id),
                ),
              )
          ).map((x) => x.id),
        )
      : new Set<string>();
    const now = new Date();
    for (const x of tasks) {
      if (used.has(x.id)) {
        if (!x.archivedAt) await tx.update(t).set({ archivedAt: now }).where(eq(t.id, x.id));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "cleaning_task.archive",
          entityType: "cleaning_task",
          entityId: x.id,
          before: x,
        });
      } else {
        await tx.delete(t).where(eq(t.id, x.id));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "cleaning_task.delete",
          entityType: "cleaning_task",
          entityId: x.id,
          before: x,
        });
      }
    }
    if (kind === "task") return used.size ? "archived" : "deleted";
    const [zone] = await tx.select().from(schema.cleaningZones).where(eq(schema.cleaningZones.id, zoneId));
    if (used.size) {
      if (!zone!.archivedAt)
        await tx.update(schema.cleaningZones).set({ archivedAt: now }).where(eq(schema.cleaningZones.id, zoneId));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "cleaning_zone.archive",
        entityType: "cleaning_zone",
        entityId: zoneId,
        before: zone,
      });
      return "archived";
    }
    await tx.delete(schema.cleaningZones).where(eq(schema.cleaningZones.id, zoneId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cleaning_zone.delete",
      entityType: "cleaning_zone",
      entityId: zoneId,
      before: zone,
    });
    return "deleted";
  });
}

/** Monter ou descendre une zone (dans son établissement) ou un poste (dans sa zone) : l'ordre suivi au nettoyage et sur la tablette. */
export async function moveCleaning(
  ctx: AccessContext,
  kind: "zone" | "task",
  id: string,
  direction: "up" | "down",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const table = kind === "zone" ? schema.cleaningZones : schema.cleaningTasks;
  const zone = kind === "zone" ? await loadZone(ctx, id, dbx) : (await loadTask(ctx, id, dbx)).zone;
  const scope =
    kind === "zone"
      ? eq(schema.cleaningZones.establishmentId, zone.establishmentId)
      : eq(schema.cleaningTasks.zoneId, zone.id);
  await dbx.transaction(async (tx) => {
    await planTenu(tx, zone.establishmentId);
    const rows = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(scope, isNull(table.archivedAt)))
      .orderBy(asc(table.position), asc(table.name));
    const i = rows.findIndex((x) => x.id === id);
    const j = direction === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
    for (const [k, x] of rows.entries())
      await tx
        .update(table)
        .set({ position: k + 1 })
        .where(eq(table.id, x.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: kind === "zone" ? "cleaning_zone.move" : "cleaning_task.move",
      entityType: kind === "zone" ? "cleaning_zone" : "cleaning_task",
      entityId: id,
      after: { direction },
    });
  });
}

/** Plan type proposé à la création (modifiable) : zones et postes courants d'une brasserie. */
export const CLEANING_PRESET: readonly { zone: string; tasks: readonly [string, CleaningFrequency, string][] }[] = [
  {
    zone: "Cuisine",
    tasks: [
      ["Plans de travail et planches", "service", "Dégraissant-désinfectant alimentaire, rinçage"],
      ["Piano, plaques et fours", "jour", "Dégraissant four, à froid"],
      ["Sols", "jour", "Balayage humide, détergent-désinfectant"],
      ["Poignées, interrupteurs, lave-mains", "jour", "Désinfectant"],
      ["Hotte et filtres", "semaine", "Filtres au lave-vaisselle ou trempage dégraissant"],
      ["Chambres froides et frigos (intérieur)", "semaine", "Vider, nettoyer, désinfecter, ranger par DLC"],
      ["Murs et plafonds", "mois", "Détergent-désinfectant"],
    ],
  },
  {
    zone: "Plonge",
    tasks: [
      ["Lave-vaisselle (vidange et filtres)", "jour", "Selon notice du fabricant"],
      ["Bacs et égouttoirs", "jour", "Détergent-désinfectant"],
    ],
  },
  {
    zone: "Salle et bar",
    tasks: [
      ["Tables et chaises", "service", "Détergent"],
      ["Comptoir, tireuse et machine à café", "jour", "Selon notice, rinçage des becs"],
      ["Sols", "jour", "Détergent"],
    ],
  },
  {
    zone: "Sanitaires et vestiaires",
    tasks: [
      ["Toilettes clients et personnel", "jour", "Détartrant-désinfectant"],
      ["Poubelles et local poubelles", "semaine", "Lavage et désinfection"],
    ],
  },
];

export async function createCleaningPreset(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  // Tout ou rien, et un seul plan même si deux personnes appuient au même instant (C13-127).
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `cleaning:${establishmentId}`);
    const [existing] = await tx
      .select({ id: schema.cleaningZones.id })
      .from(schema.cleaningZones)
      .where(and(eq(schema.cleaningZones.establishmentId, establishmentId), isNull(schema.cleaningZones.archivedAt)))
      .limit(1);
    if (existing) throw new HaccpError("Un plan de nettoyage existe déjà pour cet établissement.");
    for (const z0 of CLEANING_PRESET) {
      const zone = await saveZone(ctx, null, { establishmentId, name: z0.zone }, tx);
      for (const [name, frequency, method] of z0.tasks)
        await saveCleaningTask(ctx, null, { zoneId: zone.id, name, frequency, method }, tx);
    }
  });
}

export type PlanTask = typeof schema.cleaningTasks.$inferSelect & {
  lastDoneAt: Date | null;
  lastBy: string | null;
  due: boolean;
  late: boolean;
  doneToday: number;
  /** Heure limite du passage attendu maintenant : la sienne, sinon l'heure automatique ; la fermeture pour celui du soir. */
  limit: string;
};

/** Plan de nettoyage d'un établissement avec, pour chaque poste, le dernier passage et s'il est à faire aujourd'hui. */
export async function cleaningPlan(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean; now?: Date } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const zones = await dbx
    .select()
    .from(schema.cleaningZones)
    .where(
      and(
        eq(schema.cleaningZones.establishmentId, establishmentId),
        opts.includeArchived ? undefined : isNull(schema.cleaningZones.archivedAt),
      ),
    )
    .orderBy(asc(schema.cleaningZones.position), asc(schema.cleaningZones.name));
  if (!zones.length) return [];
  const tasks = await dbx
    .select()
    .from(schema.cleaningTasks)
    .where(
      and(
        inArray(
          schema.cleaningTasks.zoneId,
          zones.map((z0) => z0.id),
        ),
        opts.includeArchived ? undefined : isNull(schema.cleaningTasks.archivedAt),
      ),
    )
    .orderBy(asc(schema.cleaningTasks.position), asc(schema.cleaningTasks.name));
  const r = schema.cleaningRecords;
  const today = serviceDay(opts.now ?? new Date());
  const nowHHMM = serviceHHMM(opts.now ?? new Date());
  const last = await derniersPassages(
    dbx,
    tasks.map((t) => t.id),
  );
  const counts = tasks.length
    ? await dbx
        .select({ id: r.taskId, n: sql<number>`count(*)::int` })
        .from(r)
        .where(
          and(
            inArray(
              r.taskId,
              tasks.map((t) => t.id),
            ),
            isNull(r.cancelledAt),
            serviceDayIs(r.doneAt, today),
          ),
        )
        .groupBy(r.taskId)
    : [];
  // C01-100 : même règle que « À faire maintenant ». La page disait « Tout est à jour » le soir, quand l'accueil demandait le
  // second passage des postes « après chaque service ».
  const evening =
    nowHHMM >= SERVICE_SPLIT &&
    tasks.some((t) => t.frequency === "service") &&
    (await eveningServiceOn(dbx, ctx.organizationId, establishmentId, today));
  // C01-169 : un poste sans heure a son heure automatique, et un jour fermé n'a pas de retard, comme « À faire maintenant ».
  // L'une après l'autre : le plan de maîtrise sanitaire appelle cette lecture dans sa transaction.
  const open = await openOnDay(dbx, establishmentId, today);
  const settings = await reglagesJour(dbx, establishmentId);
  const l = new Map(last.map((x) => [x.id, x])),
    c = new Map(counts.map((x) => [x.id, Number(x.n)]));
  return zones.map((zone) => ({
    zone,
    tasks: tasks
      .filter((t) => t.zoneId === zone.id)
      .map((t): PlanTask => {
        const x = l.get(t.id);
        const lastDoneAt = x?.doneAt ?? null;
        const lastAt = lastDoneAt ? `${serviceDay(lastDoneAt)} ${serviceHHMM(lastDoneAt)}` : null;
        const due = !t.archivedAt && cleaningDueNow(t.frequency, lastAt, today, nowHHMM, evening);
        const limit = cleaningDueBy(
          { dueBy: t.dueBy, name: t.name, evening: eveningPassDue(t.frequency, lastAt, today, nowHHMM, evening) },
          settings?.defaultDueBy,
        );
        const since = serviceDay(t.createdAt) === today ? serviceHHMM(t.createdAt) : null;
        return {
          ...t,
          lastDoneAt,
          lastBy: x?.by ?? null,
          doneToday: c.get(t.id) ?? 0,
          due,
          limit,
          late: open && due && !dueBeforeCreation(limit, since) && checklistDue(limit, false, nowHHMM) === "en_retard",
        };
      }),
  }));
}
