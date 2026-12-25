/**
 * HACCP (lot 5, étape 2) : plan de nettoyage, listes de contrôle, huiles de friture.
 * Mêmes règles que les relevés : horodatage serveur, auteur enregistré, jamais modifié ni supprimé, annulation avec motif.
 */
import { LISTE_MODIFIEE } from "@/lib/haccp/checklist-draft";
import { serviceDayBetween, serviceDayIs, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { refusedPointsText } from "@/lib/haccp/automation";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  CLEANING_FREQUENCIES,
  SERVICE_SPLIT,
  checklistDue,
  OIL_CHECK_KINDS,
  cleaningDue,
  cleaningDueNow,
  eveningPassDue,
  freshness,
  oilConform,
  parsePercent,
  parseTemperature,
  type CleaningFrequency,
  type Freshness,
  type OilCheckKind,
} from "@/lib/haccp/rules";
import type { Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { cleaningDueBy, dueBeforeCreation, effectiveDueBy } from "@/lib/haccp/now";
import { isMoment } from "@/lib/ops/service";
import { eveningServiceOn } from "@/lib/services/haccp/evening-service";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";

import { offlineTime, type OfflineMark } from "@/lib/haccp/offline-time";
import { activeAt, correctiveTextProblem, offlineCorrectiveText } from "@/lib/haccp/corrective-text";
import { closeForCancelledSourceTx, openOnDay, openRecordedNcTx } from "@/lib/services/haccp/haccp-corrective";
import { motifSaisi } from "@/lib/format/motif";
import { unSeulGeste } from "@/lib/services/core/double-geste";
export type { OfflineMark };

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

async function scopeAll(ctx: AccessContext, ids: string[], dbx: DB) {
  for (const id of ids) await requireEstablishment(ctx, id, dbx);
}

/** Annulation tracée commune (actes de nettoyage, listes de contrôle, huiles). */
async function cancelRow(
  ctx: AccessContext,
  table: typeof schema.cleaningRecords | typeof schema.checklistRuns | typeof schema.oilChecks,
  entity: string,
  id: string,
  reason: string,
  dbx: DB,
) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Enregistrement introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.organizationId, ctx.organizationId)));
  if (!r) throw new HaccpError("Enregistrement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Cet enregistrement est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(table)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(table.id, id), isNull(table.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Cet enregistrement est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `${entity}.cancel`,
      entityType: entity,
      entityId: id,
      before: r,
      after: row,
    });
    if (table === schema.oilChecks) await closeForCancelledSourceTx(tx, ctx, { source: "huile", sourceIds: [id], why });
    if (table === schema.checklistRuns)
      await closeForCancelledSourceTx(tx, ctx, { source: "liste_controle", sourceIds: [id], why });
  });
}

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
  if (zone.archivedAt) throw new HaccpError("Cette zone est archivée.");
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
    await dbx.transaction(async (tx) => {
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
  const zoneId = kind === "zone" ? (await loadZone(ctx, id, dbx)).id : (await loadTask(ctx, id, dbx)).zone.id;
  return dbx.transaction(async (tx) => {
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
  const scope =
    kind === "zone"
      ? eq(schema.cleaningZones.establishmentId, (await loadZone(ctx, id, dbx)).establishmentId)
      : eq(schema.cleaningTasks.zoneId, (await loadTask(ctx, id, dbx)).zone.id);
  await dbx.transaction(async (tx) => {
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
  const last = tasks.length
    ? await dbx
        .selectDistinctOn([r.taskId], { id: r.taskId, doneAt: r.doneAt, by: schema.users.displayName })
        .from(r)
        .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
        .where(
          and(
            inArray(
              r.taskId,
              tasks.map((t) => t.id),
            ),
            isNull(r.cancelledAt),
          ),
        )
        .orderBy(r.taskId, desc(r.doneAt))
    : [];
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
  const [settings] = await dbx
    .select({ defaultDueBy: schema.haccpDaySettings.defaultDueBy })
    .from(schema.haccpDaySettings)
    .where(eq(schema.haccpDaySettings.establishmentId, establishmentId));
  const l = new Map(last.map((x) => [x.id, x])),
    c = new Map(counts.map((x) => [x.id, Number(x.n)]));
  return zones.map((zone) => ({
    zone,
    tasks: tasks
      .filter((t) => t.zoneId === zone.id)
      .map((t): PlanTask => {
        const x = l.get(t.id);
        const lastDoneAt = x ? new Date(x.doneAt) : null;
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

/**
 * Postes de nettoyage dus un jour donné (rapport de fermeture, v0.89) : contrairement à `cleaningPlan` (dernier passage connu,
 * pour aujourd'hui), « dû » se décide avec le dernier passage AU PLUS TARD LA VEILLE, et « fait » compte les passages de ce jour.
 * Postes actuels non archivés et créés au plus tard ce jour-là (le plan n'est pas historisé : K-145).
 */
export async function cleaningDueOn(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
    throw new HaccpError("Date incomplète : choisissez le jour, le mois et l'année.");
  const zones = await dbx
    .select()
    .from(schema.cleaningZones)
    .where(
      and(
        eq(schema.cleaningZones.organizationId, ctx.organizationId),
        eq(schema.cleaningZones.establishmentId, establishmentId),
        isNull(schema.cleaningZones.archivedAt),
      ),
    );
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
        isNull(schema.cleaningTasks.archivedAt),
        sql`${serviceDayOf(schema.cleaningTasks.createdAt)} <= ${day}::date`,
      ),
    )
    .orderBy(asc(schema.cleaningTasks.position), asc(schema.cleaningTasks.name));
  if (!tasks.length) return [];
  const r = schema.cleaningRecords,
    ids = tasks.map((t) => t.id);
  const before = await dbx
    .select({ id: r.taskId, last: sql<string>`max(${serviceDayOf(r.doneAt)})::text` })
    .from(r)
    .where(and(inArray(r.taskId, ids), isNull(r.cancelledAt), sql`${serviceDayOf(r.doneAt)} < ${day}::date`))
    .groupBy(r.taskId);
  const onDay = await dbx
    .select({ id: r.taskId, n: sql<number>`count(*)::int` })
    .from(r)
    .where(and(inArray(r.taskId, ids), isNull(r.cancelledAt), serviceDayIs(r.doneAt, day)))
    .groupBy(r.taskId);
  const last = new Map(before.map((x) => [x.id, x.last])),
    n = new Map(onDay.map((x) => [x.id, Number(x.n)]));
  const zoneName = new Map(zones.map((z0) => [z0.id, z0.name]));
  return tasks.map((t) => ({
    task: t,
    zone: zoneName.get(t.zoneId) ?? "",
    due: cleaningDue(t.frequency, last.get(t.id) ?? null, day),
    doneOn: n.get(t.id) ?? 0,
  }));
}

/**
 * Postes nettoyés, validés en une fois. v0.263 : une photo facultative par poste (photos[taskId]), enregistrée avec le nettoyage
 * et jamais modifiée ensuite (déclencheur « ajout seul »).
 */
export async function recordCleaning(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    taskIds: string[];
    comment?: string | null;
    offline?: OfflineMark | null;
    /** HACCP-08 : identifiant d'appareil d'un envoi en ligne, pour qu'un renvoi (réponse perdue) ne crée pas de doublon. */
    clientRef?: string | null;
    /** Postes retirés du plan pendant la saisie : écartés sans bloquer les autres, leurs noms sont rendus ici. */
    auRetrait?: (noms: string[]) => void;
  },
  dbx: DB = defaultDb,
  photos: Record<string, Uint8Array> = {},
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const doneAt = input.offline ? offlineTime(input.offline, now, hasPermission(ctx, "haccp.manage")) : null;
  const clientRef = input.offline?.clientRef ?? (input.clientRef && isUuid(input.clientRef) ? input.clientRef : null);
  const data = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      taskIds: z.array(z.string().uuid("Poste invalide")).max(200),
      comment: optText(500),
    })
    .parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  let ids = [...new Set(data.taskIds)];
  if (!ids.length) throw new HaccpError("Cochez au moins un poste nettoyé.");
  const rows = await dbx
    .select({ task: schema.cleaningTasks, zone: schema.cleaningZones })
    .from(schema.cleaningTasks)
    .innerJoin(schema.cleaningZones, eq(schema.cleaningZones.id, schema.cleaningTasks.zoneId))
    .where(and(eq(schema.cleaningTasks.organizationId, ctx.organizationId), inArray(schema.cleaningTasks.id, ids)));
  const valid = rows.filter(
    (r) =>
      r.zone.establishmentId === data.establishmentId &&
      activeAt(r.task.archivedAt, doneAt) &&
      activeAt(r.zone.archivedAt, doneAt),
  );
  // C01-088 : validé sans réseau, un poste retiré du plan entre-temps ne fait plus perdre tous les autres.
  // Tour 23 de l'appli HACCP : pareil avec du réseau, et la personne le lit. Un poste d'un autre établissement reste refusé.
  const retires = rows.filter((r) => r.zone.establishmentId === data.establishmentId && !valid.includes(r));
  if (!valid.length || (!doneAt && valid.length + retires.length !== ids.length))
    throw new HaccpError("Un poste est introuvable ou archivé : rechargez la page.", { code: "introuvable" });
  ids = ids.filter((id) => valid.some((r) => r.task.id === id));
  if (retires.length) input.auRetrait?.(retires.map((r) => r.task.name));
  // HX-16 (audit HACCP v0.610) : la validation en un geste reste, mais un poste déjà validé aujourd'hui ne se revalide
  // pas (pas de « tout cocher » qui gonfle le registre). Seul « après chaque service » accepte un 2e passage, le soir
  // (à partir de SERVICE_SPLIT) quand le 1er a été fait avant. Une heure dans le futur est déjà refusée (offlineTime).
  // Qui et quand restent tracés poste par poste : une ligne et une entrée de journal par poste.
  const at = doneAt ?? now;
  // Journée de service (C01-001) : à 0 h 30, l'équipe valide la fermeture de la veille.
  const day = serviceDay(at),
    hhmm = serviceHHMM(at);
  const R = schema.cleaningRecords;
  return dbx.transaction(async (tx) => {
    // Appli HACCP, tour 15 : deux tablettes valident le même poste au même instant. L'une après l'autre : la seconde voit la première.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cleaning:${data.establishmentId}`}))`);
    const sameDay = await tx
      .select({
        taskId: R.taskId,
        clientRef: R.clientRef,
        hhmm: sql<string>`${serviceTimeOf(R.doneAt)}`,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          inArray(R.taskId, ids),
          isNull(R.cancelledAt),
          serviceDayIs(R.doneAt, day),
        ),
      );
    const freq = new Map(rows.map((r) => [r.task.id, r.task.frequency]));
    const replay = sameDay.some((r) => clientRef && r.clientRef === clientRef);
    const alreadyDone = new Set(
      ids.filter((id) => {
        const passes = sameDay.filter((r) => r.taskId === id && !(clientRef && r.clientRef === clientRef));
        if (!passes.length) return false;
        const eveningPass =
          freq.get(id) === "service" && hhmm >= SERVICE_SPLIT && passes.length === 1 && passes[0]!.hhmm < SERVICE_SPLIT;
        return !eveningPass;
      }),
    );
    const todo = ids.filter((id) => !alreadyDone.has(id));
    if (!todo.length) {
      // Renvoi d'un envoi déjà reçu (réponse perdue, file hors ligne) : rien de plus, sans erreur.
      if (replay || input.offline) return 0;
      throw new HaccpError(
        ids.length > 1 ? "Ces postes sont déjà validés aujourd'hui." : "Ce poste est déjà validé aujourd'hui.",
      );
    }
    const names = new Map(rows.map((r) => [r.task.id, r.task.name]));
    const proofs = new Map<string, { data: Buffer; mime: string }>();
    for (const [taskId, bytes] of Object.entries(photos)) {
      if (!names.has(taskId)) continue; // photo d'un poste décoché : ignorée
      const p = proofPhoto(bytes, `La photo de « ${names.get(taskId)} »`);
      if (p) proofs.set(taskId, p);
    }
    // Hors ligne : un renvoi (réponse perdue) ne crée rien de plus.
    const inserted = await tx
      .insert(schema.cleaningRecords)
      .values(
        todo.map((taskId) => ({
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          taskId,
          comment: data.comment,
          recordedBy: ctx.userId,
          clientRef,
          // Heure de référence du contrôle « déjà fait aujourd'hui » (HX-16) : la même que celle enregistrée.
          doneAt: at,
        })),
      )
      .onConflictDoNothing()
      .returning();
    const withPhoto = inserted.filter((r) => proofs.has(r.taskId));
    if (withPhoto.length)
      await tx.insert(schema.cleaningRecordPhotos).values(
        withPhoto.map((r) => {
          const p = proofs.get(r.taskId)!;
          return {
            recordId: r.id,
            organizationId: ctx.organizationId,
            data: p.data,
            mime: p.mime,
            size: p.data.length,
          };
        }),
      );
    for (const r of inserted)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "cleaning.record",
        entityType: "cleaning_record",
        entityId: r.id,
        after: { ...r, photo: proofs.has(r.taskId) },
      });
    return inserted.length;
  });
}

export async function listCleaningRecords(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 5000,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const r = schema.cleaningRecords;
  return dbx
    .select({
      record: r,
      task: schema.cleaningTasks.name,
      frequency: schema.cleaningTasks.frequency,
      zone: schema.cleaningZones.name,
      establishmentName: schema.establishments.name,
      by: schema.users.displayName,
      hasPhoto: sql<boolean>`EXISTS (SELECT 1 FROM cleaning_record_photos p WHERE p.record_id = ${r.id})`,
    })
    .from(r)
    .innerJoin(schema.cleaningTasks, eq(schema.cleaningTasks.id, r.taskId))
    .innerJoin(schema.cleaningZones, eq(schema.cleaningZones.id, schema.cleaningTasks.zoneId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        serviceDayBetween(r.doneAt, period.from, period.to),
      ),
    )
    .orderBy(desc(r.doneAt))
    .limit(limit);
}

/** Photo d'un poste nettoyé : servie seulement si l'établissement du nettoyage est accessible. */
export async function readCleaningPhoto(ctx: AccessContext, recordId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(recordId)) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  const P = schema.cleaningRecordPhotos,
    r = schema.cleaningRecords;
  const [row] = await dbx
    .select({ data: P.data, mime: P.mime, est: r.establishmentId })
    .from(P)
    .innerJoin(r, eq(r.id, P.recordId))
    .where(
      and(eq(P.recordId, recordId), eq(P.organizationId, ctx.organizationId), eq(r.organizationId, ctx.organizationId)),
    );
  if (!row) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.est, dbx);
  return { data: row.data, mime: row.mime };
}

export const cancelCleaningRecord = (ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) =>
  cancelRow(ctx, schema.cleaningRecords, "cleaning_record", id, reason, dbx);

/* ──────────────── Listes de contrôle ──────────────── */

export const checklistTemplateSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom de la liste de contrôle obligatoire").max(80),
  items: z
    .array(z.string().trim().max(200))
    .transform((a) => a.filter(Boolean))
    .refine((a) => a.length > 0, "Ajoutez au moins un point de contrôle")
    .refine((a) => a.length <= 60, "60 points au maximum"),
  dueBy: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      "Heure limite incomplète : écrivez-la comme 14:30.",
    ),
  /** v0.127 : moment du service et équipe du planning (attribution automatique), points avec photo de preuve. */
  moment: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isMoment(v), "Moment invalide"),
  team: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => v || null),
  photoItems: z.array(z.coerce.number().int().min(0)).max(60).default([]),
});

async function loadTemplate(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.checklistTemplates)
    .where(and(eq(schema.checklistTemplates.id, id), eq(schema.checklistTemplates.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

export async function listChecklistTemplates(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean; now?: Date } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.checklistTemplates;
  const today = serviceDay(opts.now ?? new Date());
  return dbx
    .select({
      template: t,
      // Colonnes écrites en entier : dans une requête sur une seule table, Drizzle ne préfixe pas les colonnes et la sous-requête les confondrait.
      lastDoneAt: sql<Date | null>`(select max(cr.done_at) from checklist_runs cr where cr.template_id = "checklist_templates"."id" and cr.cancelled_at is null)`,
      doneToday: sql<number>`(select count(*)::int from checklist_runs cr where cr.template_id = "checklist_templates"."id" and cr.cancelled_at is null and ${serviceDayIs(sql`cr.done_at`, today)})`,
    })
    .from(t)
    .where(and(eq(t.establishmentId, establishmentId), opts.includeArchived ? undefined : isNull(t.archivedAt)))
    .orderBy(asc(t.position), asc(t.name));
}

export async function getChecklistTemplate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  return loadTemplate(ctx, id, dbx);
}

/**
 * Dernier passage du jour d'une liste de contrôle (hors passages annulés) : l'écran de saisie prévient avant de la refaire
 * (appli HACCP, tour 17 : deux salariés remplissaient la même liste sans le savoir).
 */
export async function checklistDoneToday(
  ctx: AccessContext,
  templateId: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
) {
  // Droit, organisation et établissement vérifiés avec la liste.
  await getChecklistTemplate(ctx, templateId, dbx);
  const r = schema.checklistRuns;
  const [row] = await dbx
    .select({ id: r.id, doneAt: r.doneAt, by: schema.users.displayName })
    .from(r)
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.templateId, templateId),
        isNull(r.cancelledAt),
        serviceDayIs(sql`${r.doneAt}`, serviceDay(opts.now ?? new Date())),
      ),
    )
    .orderBy(desc(r.doneAt))
    .limit(1);
  return row ?? null;
}

export async function saveChecklistTemplate(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof checklistTemplateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = checklistTemplateSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const photoItems = [...new Set(data.photoItems)].filter((i) => i < data.items.length).sort((a, b) => a - b);
  const extra = { moment: data.moment, team: data.team, photoItems };
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadTemplate(ctx, id, tx);
      if (before.establishmentId !== data.establishmentId)
        throw new HaccpError("Une liste de contrôle reste dans son établissement.");
      const [row] = await tx
        .update(schema.checklistTemplates)
        .set({
          name: data.name,
          items: data.items,
          dueBy: data.dueBy,
          photoItems,
          // C01-171 : le formulaire ne montre ni le moment ni l'équipe ; modifier un point les effaçait.
          ...(input.moment === undefined ? {} : { moment: data.moment }),
          ...(input.team === undefined ? {} : { team: data.team }),
        })
        .where(eq(schema.checklistTemplates.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "checklist_template.update",
        entityType: "checklist_template",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${schema.checklistTemplates.position}), 0)` })
      .from(schema.checklistTemplates)
      .where(eq(schema.checklistTemplates.establishmentId, data.establishmentId))) as [{ max: number }];
    const [row] = await tx
      .insert(schema.checklistTemplates)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        name: data.name,
        items: data.items,
        dueBy: data.dueBy,
        ...extra,
        position: Number(max) + 1,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "checklist_template.create",
      entityType: "checklist_template",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function archiveChecklistTemplate(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const before = await loadTemplate(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.checklistTemplates)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.checklistTemplates.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "checklist_template.archive" : "checklist_template.restore",
      entityType: "checklist_template",
      entityId: id,
      before,
      after: row,
    });
  });
}

export const checklistRunSchema = z.object({
  templateId: z.string().uuid("Liste de contrôle invalide"),
  answers: z.array(
    z.object({ answer: z.enum(["oui", "non", "na"], { message: "Répondez à chaque point" }), comment: optText(300) }),
  ),
  comment: optText(1000),
  /** Points tels qu'ils étaient à l'écran (C01-083). Absents : appareil resté sur l'ancienne version. */
  labels: z.array(z.string().trim().min(1).max(200)).max(60).optional(),
});

/**
 * Liste de contrôle remplie : un « Non » exige de dire ce qui a été fait. Réponses et libellés figés.
 * C01-013 : un ou plusieurs « Non » ouvrent UN écart suivi pour la liste, clos par un responsable (comme une huile ou une
 * réception non conforme). « ok » ou « vu » sont refusés, sauf pour une liste déjà gardée sur l'appareil sans réseau : la
 * refuser à l'envoi ferait perdre le contrôle.
 * v0.127 : un point marqué « photo de preuve » exige une photo quand il est répondu « Oui » ou « Non » ; une photo est acceptée sur tout point.
 */
export async function submitChecklist(
  ctx: AccessContext,
  input: z.input<typeof checklistRunSchema> & { offline?: OfflineMark | null; clientRef?: string | null },
  dbx: DB = defaultDb,
  photos: Record<number, Uint8Array> = {},
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const data = checklistRunSchema.parse(input);
  const doneAt = input.offline ? offlineTime(input.offline, now, hasPermission(ctx, "haccp.manage")) : null;
  const clientRef = input.offline?.clientRef ?? (input.clientRef && isUuid(input.clientRef) ? input.clientRef : null);
  if (clientRef) {
    const [known] = await dbx
      .select()
      .from(schema.checklistRuns)
      .where(
        and(eq(schema.checklistRuns.organizationId, ctx.organizationId), eq(schema.checklistRuns.clientRef, clientRef)),
      );
    if (known) return known;
  }
  const t = await loadTemplate(ctx, data.templateId, dbx);
  if (!activeAt(t.archivedAt, doneAt)) throw new HaccpError("Cette liste de contrôle est archivée.");
  // C01-083 : points renommés ou déplacés pendant la saisie (ou pendant l'attente du réseau) : la réponse allait au mauvais
  // point. En ligne, on le dit. Gardée sans réseau, la liste a déjà été faite : elle est enregistrée avec les points lus.
  const seen = data.labels ?? t.items.map((x) => x.trim());
  const changed = seen.length !== t.items.length || seen.some((x, i) => x !== t.items[i]!.trim());
  if (data.answers.length !== seen.length || (changed && !input.offline)) throw new HaccpError(LISTE_MODIFIEE);
  const items = seen;
  const missing = data.answers.findIndex((a, i) => a.answer === "non" && !a.comment && i >= 0);
  if (missing >= 0) throw new HaccpError(`« ${items[missing]} » : réponse « Non », indiquez ce qui a été fait.`);
  const vague = input.offline
    ? -1
    : data.answers.findIndex((a) => a.answer === "non" && correctiveTextProblem(a.comment));
  if (vague >= 0) throw new HaccpError(`« ${items[vague]} » : ${correctiveTextProblem(data.answers[vague]!.comment)}`);
  const proofs: { index: number; data: Buffer; mime: string }[] = [];
  for (const [k, bytes] of Object.entries(photos)) {
    const index = Number(k);
    if (!Number.isInteger(index) || index < 0 || index >= items.length) continue;
    const p = proofPhoto(bytes, `La photo de « ${items[index]} »`);
    if (p) proofs.push({ index, ...p });
  }
  const needPhoto = (changed ? [] : (t.photoItems ?? [])).find(
    (i) => i < items.length && data.answers[i]!.answer !== "na" && !proofs.some((p) => p.index === i),
  );
  if (needPhoto !== undefined) throw new HaccpError(`« ${items[needPhoto]} » : photo de preuve obligatoire.`);
  const answers = items.map((label, i) => ({
    label,
    answer: data.answers[i]!.answer,
    comment: data.answers[i]!.comment,
  }));
  const count = (k: string) => answers.filter((a) => a.answer === k).length;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.checklistRuns)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: t.establishmentId,
        templateId: t.id,
        templateName: t.name,
        answers,
        yesCount: count("oui"),
        noCount: count("non"),
        naCount: count("na"),
        comment: data.comment,
        moment: t.moment,
        photoCount: proofs.length,
        recordedBy: ctx.userId,
        clientRef,
        ...(doneAt ? { doneAt } : {}),
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // C01-172 : les deux envois de la même liste arrivés ensemble ; le second rend la liste déjà enregistrée.
      const [kept] = await tx
        .select()
        .from(schema.checklistRuns)
        .where(
          and(
            eq(schema.checklistRuns.organizationId, ctx.organizationId),
            eq(schema.checklistRuns.clientRef, clientRef!),
          ),
        );
      return kept!;
    }
    if (proofs.length)
      await tx.insert(schema.checklistRunPhotos).values(
        proofs.map((p) => ({
          organizationId: ctx.organizationId,
          establishmentId: t.establishmentId,
          runId: row.id,
          itemIndex: p.index,
          photo: p.data,
          mime: p.mime,
        })),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "checklist.submit",
      entityType: "checklist_run",
      entityId: row.id,
      after: { ...row, photos: proofs.map((p) => p.index), ...(changed ? { listChangedSince: true } : {}) },
    });
    const refused = answers.filter((a) => a.answer === "non");
    if (refused.length)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: t.establishmentId,
        source: "liste_controle",
        sourceId: row.id,
        title:
          refused.length === 1
            ? `${t.name} : « ${refused[0]!.label} » non conforme`
            : `${t.name} : ${refused.length} points non conformes`,
        action: refusedPointsText(refused),
        href: `/haccp/checklists/resultats/${row.id}`,
        detectedAt: row.doneAt,
      });
    return row;
  });
}

/** Points d'un passage qui ont une photo de preuve. */
export async function checklistRunPhotoIndexes(ctx: AccessContext, runId: string, dbx: DB = defaultDb) {
  await getChecklistRun(ctx, runId, dbx);
  const p = schema.checklistRunPhotos;
  return (
    await dbx
      .select({ i: p.itemIndex })
      .from(p)
      .where(and(eq(p.runId, runId), eq(p.organizationId, ctx.organizationId)))
  ).map((x) => x.i);
}

export async function readChecklistPhoto(ctx: AccessContext, runId: string, itemIndex: number, dbx: DB = defaultDb) {
  await getChecklistRun(ctx, runId, dbx);
  const p = schema.checklistRunPhotos;
  const [r] = await dbx
    .select({ photo: p.photo, mime: p.mime })
    .from(p)
    .where(and(eq(p.runId, runId), eq(p.itemIndex, itemIndex), eq(p.organizationId, ctx.organizationId)));
  if (!r) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  return { data: r.photo, mime: r.mime };
}

export async function listChecklistRuns(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 2000,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const r = schema.checklistRuns;
  return dbx
    .select({ run: r, establishmentName: schema.establishments.name, by: schema.users.displayName })
    .from(r)
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        serviceDayBetween(r.doneAt, period.from, period.to),
      ),
    )
    .orderBy(desc(r.doneAt))
    .limit(limit);
}

export const cancelChecklistRun = (ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) =>
  cancelRow(ctx, schema.checklistRuns, "checklist_run", id, reason, dbx);

/* ──────────────── Huiles de friture ──────────────── */

export const oilCheckSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  equipmentId: z.string().uuid("Friteuse obligatoire"),
  kind: z.enum(OIL_CHECK_KINDS.map((k) => k.code) as [OilCheckKind, ...OilCheckKind[]], {
    message: "Type de contrôle invalide",
  }),
  temperature: z.string().optional().nullable(),
  polarPct: z.string().optional().nullable(),
  correctiveAction: optText(500),
  comment: optText(500),
});

export async function listFryers(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.establishmentId, establishmentId),
        eq(schema.equipment.kind, "friteuse"),
        isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(asc(schema.equipment.position), asc(schema.equipment.name));
}

/** Friteuses en service et leur dernier contrôle d'huile. */
export async function fryerChecks(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const fryers = await listFryers(ctx, establishmentId, dbx);
  const o = schema.oilChecks;
  const rows = await dbx
    .select({ id: o.equipmentId, last: sql<string>`max(${o.checkedAt})` })
    .from(o)
    .where(and(eq(o.organizationId, ctx.organizationId), eq(o.establishmentId, establishmentId), isNull(o.cancelledAt)))
    .groupBy(o.equipmentId);
  const last = new Map(rows.map((r) => [r.id, new Date(r.last)]));
  return fryers.map((f) => ({ id: f.id, name: f.name, last: last.get(f.id) ?? null }));
}

/**
 * Contrôle d'huile. HX-18 (v0.614) : aussi saisi sans réseau (offline : heure de l'appareil et identifiant d'appareil) ;
 * un renvoi du même contrôle ne crée rien de plus et renvoie le contrôle déjà enregistré.
 */
export async function recordOilCheck(
  ctx: AccessContext,
  input: z.input<typeof oilCheckSchema> & { offline?: OfflineMark | null; clientRef?: string | null },
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const checkedAt = input.offline ? offlineTime(input.offline, now, hasPermission(ctx, "haccp.manage")) : null;
  // Tour 12 HACCP (v0.880) : l'envoi en ligne porte aussi l'identifiant d'appareil (renvoi après un délai dépassé).
  const clientRef = input.offline?.clientRef ?? (input.clientRef && isUuid(input.clientRef) ? input.clientRef : null);
  const data = oilCheckSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [fryer] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, data.equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (
    !fryer ||
    fryer.establishmentId !== data.establishmentId ||
    fryer.kind !== "friteuse" ||
    !activeAt(fryer.archivedAt, checkedAt)
  )
    throw new HaccpError("Friteuse introuvable ou archivée.", { code: "introuvable" });
  let temperature: string | null = null,
    polarPct: string | null = null;
  try {
    if (data.temperature?.trim()) temperature = parseTemperature(data.temperature);
    if (data.polarPct?.trim()) polarPct = parsePercent(data.polarPct);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
  if (data.kind === "controle" && temperature === null && polarPct === null)
    throw new HaccpError("Contrôle : saisissez la température ou le taux de composés polaires.");
  const check = oilConform(temperature, polarPct);
  if (!check.conform && !checkedAt && !data.correctiveAction)
    throw new HaccpError(
      `Non conforme (${check.problems.join(", ")}) : indiquez l'action corrective (huile changée, thermostat baissé…).`,
    );
  if (!check.conform && !checkedAt && correctiveTextProblem(data.correctiveAction))
    throw new HaccpError(`Action corrective : ${correctiveTextProblem(data.correctiveAction)}`);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.oilChecks)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        equipmentId: fryer.id,
        kind: data.kind,
        temperature,
        polarPct,
        conform: check.conform,
        correctiveAction: check.conform
          ? null
          : checkedAt
            ? offlineCorrectiveText(data.correctiveAction)
            : data.correctiveAction,
        comment: data.comment,
        recordedBy: ctx.userId,
        clientRef,
        ...(checkedAt ? { checkedAt } : {}),
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // Renvoi d'un contrôle déjà reçu : rien de plus, on renvoie celui qui est enregistré.
      const [kept] = await tx
        .select()
        .from(schema.oilChecks)
        .where(
          and(eq(schema.oilChecks.organizationId, ctx.organizationId), eq(schema.oilChecks.clientRef, clientRef!)),
        );
      return kept!;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "oil_check.record",
      entityType: "oil_check",
      entityId: row.id,
      after: row,
    });
    if (!row.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: data.establishmentId,
        source: "huile",
        sourceId: row.id,
        title: `Friteuse « ${fryer.name} » : huile non conforme (${check.problems.join(", ")})`,
        action: row.correctiveAction,
        href: `/haccp/huiles?e=${data.establishmentId}`,
        detectedAt: row.checkedAt,
      });
    return row;
  });
}

export async function listOilChecks(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 5000,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const o = schema.oilChecks;
  return dbx
    .select({
      check: o,
      fryer: schema.equipment.name,
      establishmentName: schema.establishments.name,
      by: schema.users.displayName,
    })
    .from(o)
    .innerJoin(schema.equipment, eq(schema.equipment.id, o.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, o.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, o.recordedBy))
    .where(
      and(
        eq(o.organizationId, ctx.organizationId),
        inArray(o.establishmentId, establishmentIds),
        serviceDayBetween(o.checkedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(o.checkedAt))
    .limit(limit);
}

export const cancelOilCheck = (ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) =>
  cancelRow(ctx, schema.oilChecks, "oil_check", id, reason, dbx);

/* ──────────────── Tableau de bord ──────────────── */

export type RoutineStats = {
  /** Établissement ouvert aujourd'hui (réglage, puis planning) ; fermé, rien n'est attendu. */
  open: boolean;
  cleaning: {
    last: Date | null;
    total: number;
    freshness: Freshness;
    dueToday: number;
    tasks: number;
    lateToday: string[];
  };
  checklists: {
    last: Date | null;
    total: number;
    freshness: Freshness;
    templates: number;
    notDoneToday: string[];
    lateToday: string[];
  };
  oils: { last: Date | null; total: number; freshness: Freshness; fryers: number };
  nonConform7d: number;
  /** Même total, registre par registre. */
  nonConform: { checklists: number; huiles: number };
};

export async function routineStats(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<RoutineStats> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = schema.cleaningRecords,
    r = schema.checklistRuns,
    o = schema.oilChecks;
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const toDate = (v: Date | string | null) => (v ? new Date(v) : null);
  const [cs] = await dbx
    .select({ last: sql<Date | null>`max(${c.doneAt})`, total: sql<number>`count(*)::int` })
    .from(c)
    .where(and(eq(c.establishmentId, establishmentId), isNull(c.cancelledAt)));
  const [rs] = await dbx
    .select({
      last: sql<Date | null>`max(${r.doneAt})`,
      total: sql<number>`count(*)::int`,
      nc: sql<number>`count(*) filter (where ${r.noCount} > 0 and ${r.doneAt} >= ${since.toISOString()})::int`,
    })
    .from(r)
    .where(and(eq(r.establishmentId, establishmentId), isNull(r.cancelledAt)));
  const [os] = await dbx
    .select({
      last: sql<Date | null>`max(${o.checkedAt})`,
      total: sql<number>`count(*)::int`,
      nc: sql<number>`count(*) filter (where not ${o.conform} and ${o.checkedAt} >= ${since.toISOString()})::int`,
    })
    .from(o)
    .where(and(eq(o.establishmentId, establishmentId), isNull(o.cancelledAt)));
  const plan = await cleaningPlan(ctx, establishmentId, { now }, dbx);
  const tasks = plan.flatMap((z0) => z0.tasks);
  const templates = await listChecklistTemplates(ctx, establishmentId, { now }, dbx);
  // C01-146 : un jour fermé, rien n'est attendu ; et une liste sans heure a son heure automatique, comme « À faire maintenant ».
  const open = await openOnDay(dbx, establishmentId, serviceDay(now));
  const [day] = await dbx
    .select({ defaultDueBy: schema.haccpDaySettings.defaultDueBy })
    .from(schema.haccpDaySettings)
    .where(eq(schema.haccpDaySettings.establishmentId, establishmentId));
  const expectedTasks = open ? tasks : [];
  const expectedLists = open
    ? templates
        .filter((t) => Number(t.doneToday) === 0)
        .map((t) => ({
          name: t.template.name,
          due: effectiveDueBy(t.template.dueBy, t.template.name, day?.defaultDueBy),
        }))
    : [];
  const fryers = await listFryers(ctx, establishmentId, dbx);
  const cl = toDate(cs!.last),
    rl = toDate(rs!.last),
    ol = toDate(os!.last);
  return {
    open,
    cleaning: {
      last: cl,
      total: Number(cs!.total),
      freshness: tasks.length || cl ? freshness(cl, now) : "missing",
      dueToday: expectedTasks.filter((t) => t.due).length,
      tasks: tasks.length,
      lateToday: expectedTasks.filter((t) => t.late).map((t) => `${t.name} (avant ${t.limit})`),
    },
    checklists: {
      last: rl,
      total: Number(rs!.total),
      freshness: freshness(rl, now),
      templates: templates.length,
      notDoneToday: expectedLists.map((l) => l.name),
      lateToday: expectedLists
        .filter((l) => checklistDue(l.due, false, serviceHHMM(now)) === "en_retard")
        .map((l) => `${l.name} (avant ${l.due})`),
    },
    oils: { last: ol, total: Number(os!.total), freshness: freshness(ol, now), fryers: fryers.length },
    nonConform7d: Number(rs!.nc) + Number(os!.nc),
    nonConform: { checklists: Number(rs!.nc), huiles: Number(os!.nc) },
  };
}

export async function getChecklistRun(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(id)) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  const r = schema.checklistRuns;
  const [row] = await dbx
    .select({ run: r, establishmentName: schema.establishments.name, by: schema.users.displayName })
    .from(r)
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.run.establishmentId, dbx);
  return row;
}
