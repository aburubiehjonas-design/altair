import { and, eq, inArray, isNull, asc, sql, ne, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { EQUIPMENT_KINDS, type EquipmentKind, RECEPTION_CATEGORIES, type ReceptionCategory } from "@/lib/haccp/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { requireEstablishment } from "@/lib/services/core/scope";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { cleNom } from "@/lib/format/sans-accent";
import { plageImpossible } from "@/lib/haccp/plage-equipement";
import { HaccpError } from "@/lib/haccp/errors";
import { isPremises } from "@/lib/maintenance/rules";
import { closeForRetiredEquipmentTx } from "@/lib/services/haccp/haccp-corrective";
import { optText, optTemp, loadEquipment } from "@/lib/services/haccp/haccp-commun";

/* ──────────────── Équipements ──────────────── */

export const equipmentSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    name: z.string().trim().min(1, "Nom obligatoire").max(80),
    kind: z.enum(EQUIPMENT_KINDS.map((k) => k.code) as [EquipmentKind, ...EquipmentKind[]], {
      message: "Type d'équipement invalide",
    }),
    location: optText(80),
    tempTracked: z.boolean().default(true),
    tempMin: optTemp,
    tempMax: optTemp,
    readingsPerDay: z.coerce
      .number()
      .int()
      .min(1, "1 à 4 relevés par jour")
      .max(4, "1 à 4 relevés par jour")
      .default(2),
    /** HX-24 : denrée la plus sensible stockée (la plage est un repère réglé sur elle). */
    foodCategory: z
      .enum(RECEPTION_CATEGORIES.map((k) => k.code) as [ReceptionCategory, ...ReceptionCategory[]], {
        message: "Denrée invalide",
      })
      .optional()
      .nullable()
      .or(z.literal("").transform(() => null)),
    /** HX-24 : motif obligatoire quand la plage d'un équipement existant change. */
    thresholdReason: optText(300),
  })
  .superRefine((v, c) => {
    if (v.tempMin !== null && v.tempMax !== null && Number(v.tempMin) > Number(v.tempMax))
      c.addIssue({ code: "custom", message: "La température minimale doit être inférieure à la maximale." });
    if (v.tempTracked && v.tempMin === null && v.tempMax === null)
      c.addIssue({
        code: "custom",
        message: "Indiquez au moins une limite de température (minimum ou maximum) pour un équipement suivi.",
      });
    else if (v.tempTracked) {
      const impossible = plageImpossible(v.kind, v.tempMin, v.tempMax);
      if (impossible) c.addIssue({ code: "custom", message: impossible });
    }
  });
export type EquipmentInput = z.input<typeof equipmentSchema>;

export async function listEquipment(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { includeArchived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  return dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.organizationId, ctx.organizationId),
        inArray(schema.equipment.establishmentId, establishmentIds),
        opts.includeArchived ? undefined : isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(asc(schema.equipment.position), asc(schema.equipment.name));
}

const cleEquipement = (x: string | null | undefined) => cleNom(x ?? "");

/**
 * Équipement en service de même nom, au même emplacement (C07-178) : deux « Frigo » identiques ne se distinguent plus sur
 * la tablette, et un relevé peut être noté sur le mauvais. Un ajout sans emplacement ne s'en distingue pas non plus (C01-517).
 * Contrôle de l'ajout à la main ; l'import garde ses noms.
 */
export async function equipementHomonyme(
  ctx: AccessContext,
  e: { establishmentId: string; name: string; location?: string | null },
  dbx: DB = defaultDb,
): Promise<string | null> {
  const memes = (await listEquipment(ctx, [e.establishmentId], {}, dbx)).filter(
    (x) =>
      cleEquipement(x.name) === cleEquipement(e.name) &&
      (!cleEquipement(e.location) || cleEquipement(x.location) === cleEquipement(e.location)),
  );
  return memes[0]?.name ?? null;
}

export async function saveEquipment(ctx: AccessContext, id: string | null, input: EquipmentInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const data = equipmentSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const values = {
    name: data.name,
    kind: data.kind,
    location: data.location,
    tempTracked: data.tempTracked,
    tempMin: data.tempMin,
    tempMax: data.tempMax,
    readingsPerDay: data.readingsPerDay,
    foodCategory: data.foodCategory ?? null,
  };
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadEquipment(ctx, id, tx);
      if (before.establishmentId !== data.establishmentId)
        throw new HaccpError("Un équipement ne change pas d'établissement : archivez-le et créez-en un nouveau.");
      // Page restée ouverte (C01-611) : la réponse disait « enregistré » pour un équipement qui ne sert plus.
      if (before.archivedAt) throw new HaccpError("Cet équipement a été retiré : réactivez-le avant de le modifier.");
      // La ligne des locaux se reconnaît à son nom et à son type (C06-296).
      if (isPremises(before) && !isPremises(data))
        throw new HaccpError(
          "La ligne des locaux garde son nom et son type : c'est elle qui reçoit les pannes sans équipement.",
        );
      // HX-24 : un changement de plage exige un motif, gardé dans l'historique de l'équipement (ajout seul).
      const num = (x: string | null) => (x === null ? null : Number(x));
      const thresholdChanged = num(before.tempMin) !== num(data.tempMin) || num(before.tempMax) !== num(data.tempMax);
      if (thresholdChanged) {
        const why = data.thresholdReason ?? "";
        if (why.length < 3)
          throw new HaccpError("Plage modifiée : indiquez le motif (ex. frigo réservé aux viandes hachées).");
        // Règle des motifs, mais l'aide d'une action corrective (« produits jetés ») n'a rien à faire ici (C07-207).
        if (correctiveTextProblem(why))
          throw new HaccpError(
            "Motif trop court : dites en quelques mots pourquoi la plage change (ex. frigo réservé aux viandes hachées).",
          );
        await tx.insert(schema.equipmentThresholdChanges).values({
          organizationId: ctx.organizationId,
          establishmentId: before.establishmentId,
          equipmentId: id,
          oldMin: before.tempMin,
          oldMax: before.tempMax,
          newMin: data.tempMin,
          newMax: data.tempMax,
          reason: why,
          changedBy: ctx.userId,
        });
      }
      const [row] = await tx.update(schema.equipment).set(values).where(eq(schema.equipment.id, id)).returning();
      if (before.tempTracked && !data.tempTracked) await closeForRetiredEquipmentTx(tx, ctx, id, "Suivi coupé");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "equipment.update",
        entityType: "equipment",
        entityId: id,
        before,
        after: thresholdChanged ? { ...row, thresholdReason: data.thresholdReason } : row,
      });
      return row!;
    }
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${schema.equipment.position}), 0)` })
      .from(schema.equipment)
      .where(eq(schema.equipment.establishmentId, data.establishmentId))) as [{ max: number }];
    const [row] = await tx
      .insert(schema.equipment)
      .values({
        ...values,
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        position: Number(max) + 1,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.create",
      entityType: "equipment",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

/** Équipements courants cochés à la mise en place : tous ajoutés, ou aucun si l'un échoue (l'écran dit alors vrai). */
export async function addStarterEquipment(
  ctx: AccessContext,
  establishmentId: string,
  picked: readonly { name: string; kind: string; location: string }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  await dbx.transaction(async (tx) => {
    for (const x of picked) {
      const k = EQUIPMENT_KINDS.find((e) => e.code === x.kind);
      await saveEquipment(
        ctx,
        null,
        {
          establishmentId,
          name: x.name,
          kind: x.kind as EquipmentInput["kind"],
          location: x.location,
          // Une hotte ou un four n'a pas de plage : aucun relevé ne lui est demandé.
          tempTracked: !!(k?.min || k?.max),
          tempMin: k?.min ?? "",
          tempMax: k?.max ?? "",
          readingsPerDay: "2",
          foodCategory: null,
          thresholdReason: "",
        },
        tx,
      );
    }
  });
}

/** Équipement retiré : ses pannes ne sont plus à suivre, leurs alertes s'éteignent dans la cloche (C06-107). */
async function settleIssuesOf(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], organizationId: string, id: string) {
  const p = schema.maintenanceIssues;
  const open = await tx
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.organizationId, organizationId), eq(p.equipmentId, id), ne(p.status, "resolu")));
  for (const x of open)
    await settleNotifications(tx, organizationId, {
      // « Panne rouverte », reçue par la personne qui avait signalé, restait non lue pour toujours (C06-434).
      kinds: ["panne_signalee", "petite_panne", "devis_a_valider", "panne_rouverte"],
      href: `/maintenance/pannes/${x.id}`,
    });
}

export async function setEquipmentArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const before = await loadEquipment(ctx, id, dbx);
  if (!!before.archivedAt === archived) return;
  // C11-168 : un autre du même nom a été ajouté entre-temps au même endroit, l'ancien reviendrait en double.
  const jumeau = archived ? null : await equipementHomonyme(ctx, before, dbx);
  if (jumeau)
    throw new HaccpError(`« ${jumeau} » a été ajouté de nouveau au même endroit et sert déjà : retirez-le d'abord.`);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.equipment)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.equipment.id, id))
      .returning();
    if (archived) {
      await settleIssuesOf(tx, ctx.organizationId, id);
      await closeForRetiredEquipmentTx(tx, ctx, id, "Équipement retiré");
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "equipment.archive" : "equipment.restore",
      entityType: "equipment",
      entityId: id,
      before,
      after: row,
    });
  });
}

/** HX-24 : historique des changements de plage d'un équipement (le plus récent d'abord), avec motif et auteur. */
export async function equipmentThresholdHistory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await loadEquipment(ctx, id, dbx);
  const H = schema.equipmentThresholdChanges;
  return dbx
    .select({ change: H, by: schema.users.displayName })
    .from(H)
    .innerJoin(schema.users, eq(schema.users.id, H.changedBy))
    .where(and(eq(H.organizationId, ctx.organizationId), eq(H.equipmentId, id)))
    .orderBy(desc(H.createdAt));
}

/**
 * Supprimer un équipement (demande du porteur, v0.198) : effacé pour de bon s'il n'a aucun historique (relevé, sonde,
 * contrôle d'huile, panne, intervention, facture, méthode de refroidissement) ; sinon archivé et masqué de la liste, ses enregistrements HACCP restent
 * intacts (un registre ne s'efface jamais).
 */
export async function deleteEquipment(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
): Promise<"deleted" | "archived"> {
  assertPermission(ctx, "haccp.manage");
  const before = await loadEquipment(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    const refs = [
      schema.temperatureReadings,
      schema.temperatureSensors,
      schema.oilChecks,
      schema.maintenanceIssues,
      schema.maintenanceInterventions,
      schema.maintenanceInvoices,
      schema.equipmentThresholdChanges,
      // C01-378 : effacée, la cellule disparaissait de la méthode de refroidissement qui la nomme.
      schema.coolingMethods,
    ] as const;
    let used = false;
    for (const t of refs) {
      const [hit] = await tx.select({ id: t.id }).from(t).where(eq(t.equipmentId, id)).limit(1);
      if (hit) {
        used = true;
        break;
      }
    }
    if (used) {
      const [row] = await tx
        .update(schema.equipment)
        .set({ archivedAt: before.archivedAt ?? new Date() })
        .where(eq(schema.equipment.id, id))
        .returning();
      await settleIssuesOf(tx, ctx.organizationId, id);
      await closeForRetiredEquipmentTx(tx, ctx, id, "Équipement retiré");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "equipment.archive",
        entityType: "equipment",
        entityId: id,
        before,
        after: row,
      });
      return "archived";
    }
    await tx.delete(schema.equipment).where(eq(schema.equipment.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.delete",
      entityType: "equipment",
      entityId: id,
      before,
    });
    return "deleted";
  });
}
