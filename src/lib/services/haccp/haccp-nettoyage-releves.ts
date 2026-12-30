import { derniersPassages } from "@/lib/db/dernier-passage";
import { serviceDayOf, serviceDayIs, serviceTimeOf, serviceDayBetween } from "@/lib/db/service-day";
import { and, eq, isNull, inArray, sql, asc, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { cleaningDue, SERVICE_SPLIT } from "@/lib/haccp/rules";
import { type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";
import { type OfflineMark, offlineTime } from "@/lib/haccp/offline-time";
import { activeAt } from "@/lib/haccp/corrective-text";
import { MAX_LIGNES_PAR_ENVOI } from "@/lib/services/haccp/haccp-commun";
import { isUuid, optText, scopeAll, cancelRow } from "@/lib/services/haccp/haccp-routines-commun";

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
  const before = await derniersPassages(dbx, ids, day);
  const onDay = await dbx
    .select({ id: r.taskId, n: sql<number>`count(*)::int` })
    .from(r)
    .where(and(inArray(r.taskId, ids), isNull(r.cancelledAt), serviceDayIs(r.doneAt, day)))
    .groupBy(r.taskId);
  const last = new Map(before.map((x) => [x.id, serviceDay(x.doneAt)])),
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
    /** Postes validés entre-temps par un collègue : pas comptés deux fois, leurs noms sont rendus ici (C01-373). */
    dejaFaits?: (noms: string[]) => void;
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
      taskIds: z.array(z.string().uuid("Poste invalide")).max(MAX_LIGNES_PAR_ENVOI),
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
    throw new HaccpError("Un poste est introuvable ou archivé : il n'est plus au plan de nettoyage.", {
      code: "introuvable",
    });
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
    if (alreadyDone.size) input.dejaFaits?.([...alreadyDone].map((id) => names.get(id)!));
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

/** Nombre de nettoyages d'une période (annulés compris) : pages de l'historique. */
export async function countCleaningRecords(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = schema.cleaningRecords;
  return dbx.$count(
    r,
    and(
      eq(r.organizationId, ctx.organizationId),
      eq(r.establishmentId, establishmentId),
      serviceDayBetween(r.doneAt, period.from, period.to),
    ),
  );
}

export async function listCleaningRecords(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 5000,
  offset = 0,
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
    .orderBy(desc(r.doneAt), desc(r.id))
    .limit(limit)
    .offset(offset);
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
