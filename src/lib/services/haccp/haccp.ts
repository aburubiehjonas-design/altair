/**
 * HACCP (lot 5, étape 1) : équipements, relevés de température, contrôles à réception, tableau de bord.
 * Règles : un relevé n'est jamais inventé ni modifié (spec §20) ; l'heure est celle de l'enregistrement ;
 * une erreur s'annule avec un motif (trace conservée, garde en base) ; une non-conformité exige une action corrective.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { serviceDayBetween, serviceDayIs, serviceDayOf } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { LATE_ALERT_MINUTES, checkDeclaredTime, lateEntryText, lateMinutes } from "@/lib/haccp/offline-time";
import {
  EQUIPMENT_KINDS,
  EXTRA_CONTROL_LABELS,
  strictColdCategories,
  RECEPTION_CATEGORIES,
  RECEPTION_GOODS,
  TemperatureInputError,
  receptionCategoryLabel,
  type ReceptionGoods,
  dlcExpired,
  formatRange,
  formatTemperature,
  freshness,
  isConform,
  parseTemperature,
  type EquipmentKind,
  type Freshness,
  type ReceptionCategory,
  DLC_TROP_LOIN,
  dlcTropLoin,
} from "@/lib/haccp/rules";
import { toDecimal, type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { activeAt, correctiveTextProblem, offlineCorrectiveText } from "@/lib/haccp/corrective-text";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  closeForCancelledSourceTx,
  closeForSettledLotsTx,
  openCorrectiveActionTx,
} from "@/lib/services/haccp/haccp-corrective";
import { dispatchNotification, membersWith, settleNotifications } from "@/lib/services/core/notification-center";

import { HaccpError } from "@/lib/haccp/errors";
import { pluriel } from "@/lib/format/pluriel";
import { motifSaisi } from "@/lib/format/motif";
export { HaccpError };

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optTemp = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    if (!v || !v.trim()) return null;
    try {
      return parseTemperature(v);
    } catch (e) {
      c.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  });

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
  });
export type EquipmentInput = z.input<typeof equipmentSchema>;

async function loadEquipment(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, id), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new HaccpError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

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
      // HX-24 : un changement de plage exige un motif, gardé dans l'historique de l'équipement (ajout seul).
      const num = (x: string | null) => (x === null ? null : Number(x));
      const thresholdChanged = num(before.tempMin) !== num(data.tempMin) || num(before.tempMax) !== num(data.tempMax);
      if (thresholdChanged) {
        const why = data.thresholdReason ?? "";
        if (why.length < 3)
          throw new HaccpError("Plage modifiée : indiquez le motif (ex. frigo réservé aux viandes hachées).");
        if (correctiveTextProblem(why)) throw new HaccpError(`Motif : ${correctiveTextProblem(why)}`);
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
          tempTracked: true,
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
      kinds: ["panne_signalee", "petite_panne", "devis_a_valider"],
      href: `/maintenance/pannes/${x.id}`,
    });
}

export async function setEquipmentArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const before = await loadEquipment(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.equipment)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.equipment.id, id))
      .returning();
    if (archived) await settleIssuesOf(tx, ctx.organizationId, id);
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
 * contrôle d'huile, panne, intervention, facture) ; sinon archivé et masqué de la liste, ses enregistrements HACCP restent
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

/* ──────────────── Relevés de température ──────────────── */

/** Auteur affiché d'un relevé : la personne, ou « Sonde … » pour une mesure transmise par une sonde (v0.136). */
const readingAuthor = sql<string>`coalesce(${schema.users.displayName}, 'Sonde « ' || regexp_replace(${schema.temperatureSensors.name}, '^sonde\\s+', '', 'i') || ' »')`;

export const readingsSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  entries: z
    .array(
      z.object({
        equipmentId: z.string().uuid("Équipement invalide"),
        temperature: z.string(),
        correctiveAction: optText(500),
        comment: optText(500),
        /** Identifiant créé par l'appareil (relevé saisi hors ligne) : un renvoi du même relevé n'est jamais compté deux fois. */
        clientRef: z.string().uuid("Relevé hors ligne invalide").optional().nullable(),
      }),
    )
    .max(200),
  /** Saisie hors ligne (v0.172) : heure réelle du relevé sur l'appareil (HX-02 : 12 h au plus, 72 h pour un responsable). */
  offline: z
    .object({
      readAt: z
        .string()
        .datetime({ offset: true, message: "Heure du relevé hors ligne incomplète : écrivez-la comme 14:30." }),
    })
    .optional()
    .nullable(),
});
export type ReadingsInput = z.input<typeof readingsSchema>;
/**
 * Tournée des équipements : enregistre les températures saisies (lignes vides ignorées). L'heure est celle de
 * l'enregistrement, sauf pour une tournée saisie hors ligne (heure de l'appareil, marquée « hors ligne »). HX-02 : l'heure
 * de réception (serveur, `created_at`) est gardée à côté ; un écart de plus d'1 h prévient les responsables HACCP.
 */
export async function recordTemperatures(
  ctx: AccessContext,
  input: ReadingsInput,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const data = readingsSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  let readAt: Date | null = null;
  if (data.offline) {
    try {
      readAt = checkDeclaredTime(new Date(data.offline.readAt), now, hasPermission(ctx, "haccp.manage"));
    } catch (e) {
      throw new HaccpError(
        (e as Error).message
          .replace("Heure dans le futur", "Heure du relevé dans le futur")
          .replace("Saisie hors ligne trop ancienne", "Relevé hors ligne trop ancien")
          .replace("refaites-la", "il n'est pas enregistré, refaites le relevé"),
      );
    }
    if (data.entries.some((e) => e.temperature.trim() !== "" && !e.clientRef))
      throw new HaccpError("Relevé hors ligne invalide : rechargez la page.");
  }
  let filled = data.entries.filter((e) => e.temperature.trim() !== "");
  const refs = filled.map((e) => e.clientRef).filter((r): r is string => !!r);
  if (refs.length) {
    // Renvoi d'un relevé déjà reçu (réseau coupé pendant la réponse) : ignoré, jamais en double.
    const known = await dbx
      .select({ ref: schema.temperatureReadings.clientRef })
      .from(schema.temperatureReadings)
      .where(
        and(
          eq(schema.temperatureReadings.organizationId, ctx.organizationId),
          inArray(schema.temperatureReadings.clientRef, refs),
        ),
      );
    const seen = new Set(known.map((k) => k.ref));
    filled = filled.filter((e) => !e.clientRef || !seen.has(e.clientRef));
    if (!filled.length) return { count: 0, nonConform: 0, duplicates: refs.length };
  }
  if (!filled.length) throw new HaccpError("Saisissez au moins une température.");
  if (new Set(filled.map((e) => e.equipmentId)).size !== filled.length)
    throw new HaccpError("Un équipement apparaît deux fois.");
  const eqs = await dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.organizationId, ctx.organizationId),
        inArray(
          schema.equipment.id,
          filled.map((e) => e.equipmentId),
        ),
      ),
    );
  const byId = new Map(eqs.map((e) => [e.id, e]));
  // C01-088 : tournée faite sans réseau. Un seul équipement retiré entre-temps faisait refuser les vingt relevés. Les bons
  // sont enregistrés, les autres restent sur l'appareil avec leur motif.
  const refused: { clientRef: string; reason: string }[] = [];
  if (readAt) {
    filled = filled.filter((e) => {
      const q = byId.get(e.equipmentId);
      let reason: string | null = null;
      if (!q || q.establishmentId !== data.establishmentId || !activeAt(q.archivedAt, readAt))
        reason = `« ${q?.establishmentId === data.establishmentId ? q.name : "Équipement"} » n'est plus suivi`;
      else
        try {
          parseTemperature(e.temperature);
        } catch (err) {
          reason = `${q.name} : ${(err as TemperatureInputError).message}`;
        }
      if (reason) refused.push({ clientRef: e.clientRef!, reason });
      return !reason;
    });
    if (!filled.length) throw new HaccpError(`${refused[0]!.reason}.`, { code: "introuvable" });
  } else {
    // Tour 23 de l'appli HACCP : pareil avec du réseau. Un équipement retiré du suivi pendant la tournée est écarté et nommé ;
    // celui d'un autre établissement reste refusé plus bas.
    filled = filled.filter((e) => {
      const q = byId.get(e.equipmentId);
      const retire = !!q && q.establishmentId === data.establishmentId && !activeAt(q.archivedAt, null);
      if (retire) refused.push({ clientRef: e.clientRef ?? "", reason: `« ${q.name} » n'est plus suivi` });
      return !retire;
    });
    if (!filled.length)
      throw new HaccpError(`${refused.map((r) => r.reason).join(", ")} : aucun relevé à enregistrer.`, {
        code: "introuvable",
      });
  }
  const rows = filled.map((e) => {
    const q = byId.get(e.equipmentId);
    if (!q || q.establishmentId !== data.establishmentId || !activeAt(q.archivedAt, readAt))
      throw new HaccpError("Un équipement est introuvable ou archivé : rechargez la page.", { code: "introuvable" });
    let t: string;
    try {
      t = parseTemperature(e.temperature);
    } catch (err) {
      throw new HaccpError(`${q.name} : ${(err as TemperatureInputError).message}`);
    }
    const conform = isConform(t, q.tempMin, q.tempMax);
    if (!conform && !readAt && !e.correctiveAction)
      throw new HaccpError(
        `${q.name} : température hors plage, indiquez l'action corrective (ex. porte fermée, produits déplacés, technicien appelé).`,
      );
    // HX-01 : « ok », « rien » ou « vu » ne disent pas ce qui a été fait.
    if (!conform && !readAt && correctiveTextProblem(e.correctiveAction))
      throw new HaccpError(`${q.name} : ${correctiveTextProblem(e.correctiveAction)}`);
    return {
      organizationId: ctx.organizationId,
      establishmentId: data.establishmentId,
      equipmentId: q.id,
      temperature: t,
      tempMin: q.tempMin,
      tempMax: q.tempMax,
      conform,
      correctiveAction: conform ? null : readAt ? offlineCorrectiveText(e.correctiveAction) : e.correctiveAction,
      comment: e.comment,
      recordedBy: ctx.userId,
      clientRef: e.clientRef ?? null,
      // HX-02 : hors ligne, l'heure de réception (serveur) est gardée à côté de l'heure déclarée par l'appareil.
      ...(readAt ? { readAt, enteredOffline: true, createdAt: now } : {}),
    };
  });
  return dbx.transaction(async (tx) => {
    const inserted = await tx.insert(schema.temperatureReadings).values(rows).onConflictDoNothing().returning();
    for (const r of inserted)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "temperature.record",
        entityType: "temperature_reading",
        entityId: r.id,
        after: r,
      });
    // Hors plage : une action corrective suivie est ouverte (à clôturer après retour en plage) et les responsables HACCP sont prévenus.
    const bad = inserted.filter((r) => !r.conform);
    if (bad.length) {
      // Tour 8 HACCP (v0.863) : « −20,0 °C hors plage (≤ −18 °C) » et non « -20.0 °C hors plage (… à −18.0 °C) » dans
      // la cloche, l'e-mail et le registre des actions correctives.
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId);
      for (const r of bad) {
        const q = byId.get(r.equipmentId)!;
        await openCorrectiveActionTx(tx, {
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          source: "releve_hors_plage",
          sourceId: r.id,
          dedupKey: `releve:${r.id}`,
          title: `${q.name} : ${formatTemperature(r.temperature)} hors plage (${formatRange(r.tempMin, r.tempMax)})`,
          detail: `Action immédiate indiquée : ${r.correctiveAction ?? "—"}. À clôturer après un relevé revenu dans la plage ; si l'appareil est en panne, signalez-le.`,
          detectedAt: r.readAt,
          createdBy: ctx.userId,
        });
      }
      // Une notification par relevé, pas une par équipement : cinq frigos hors plage envoyaient cinq e-mails et cinq
      // sonneries à chaque responsable.
      const line = (r: (typeof bad)[number]) =>
        `${byId.get(r.equipmentId)!.name} : ${formatTemperature(r.temperature)}`;
      const one = bad.length === 1 ? bad[0]! : null;
      await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "temperature_hors_plage",
        title: one ? `${line(one)} hors plage` : `${bad.length} équipements hors plage`,
        body: one ? `Action indiquée : ${one.correctiveAction ?? "—"}` : bad.map(line).join(" · "),
        href: `/haccp/temperatures?e=${data.establishmentId}`,
      });
    }
    // HX-02 : relevé antidaté de plus d'1 h (envoyé longtemps après l'heure indiquée) : les responsables HACCP sont prévenus.
    const late = inserted.filter((r) => lateMinutes(r.readAt, r.createdAt) > LATE_ALERT_MINUTES);
    if (late.length) {
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId);
      await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "releve_saisi_en_retard",
        title: `${pluriel(late.length, "relevé saisi")} en retard`,
        // Tous nommés : seul le premier l'était, les autres se découvraient en ouvrant la page.
        body: `${late.map((r) => byId.get(r.equipmentId)?.name ?? "Équipement").join(", ")} : ${lateEntryText(late[0]!.readAt, late[0]!.createdAt) ?? "saisi en retard"}`,
        href: `/haccp/temperatures?e=${data.establishmentId}`,
      });
    }
    const duplicates = rows.length - inserted.length + (refs.length - filled.filter((e) => e.clientRef).length);
    return {
      count: inserted.length,
      nonConform: inserted.filter((r) => !r.conform).length,
      ...(duplicates ? { duplicates } : {}),
      ...(refused.length ? { refused } : {}),
    };
  });
}

export async function cancelReading(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Relevé introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.temperatureReadings)
    .where(
      and(eq(schema.temperatureReadings.id, id), eq(schema.temperatureReadings.organizationId, ctx.organizationId)),
    );
  if (!r) throw new HaccpError("Relevé introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Ce relevé est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.temperatureReadings)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.temperatureReadings.id, id), isNull(schema.temperatureReadings.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce relevé est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "temperature.cancel",
      entityType: "temperature_reading",
      entityId: id,
      before: r,
      after: row,
    });
    await closeForCancelledSourceTx(tx, ctx, { source: "releve_hors_plage", sourceIds: [id], why });
  });
}

type ReadingFilter = {
  equipmentId?: string | null;
  /** Seulement ces équipements (recherche par nom de l'Historique). */
  equipmentIds?: string[];
  nonConformOnly?: boolean;
  sensorExceptionsOnly?: boolean;
};
const readingsWhere = (ctx: AccessContext, establishmentIds: string[], period: Period, opts: ReadingFilter) => {
  const r = schema.temperatureReadings;
  return and(
    eq(r.organizationId, ctx.organizationId),
    inArray(r.establishmentId, establishmentIds),
    serviceDayBetween(r.readAt, period.from, period.to),
    opts.equipmentId && isUuid(opts.equipmentId) ? eq(r.equipmentId, opts.equipmentId) : undefined,
    opts.equipmentIds ? inArray(r.equipmentId, opts.equipmentIds) : undefined,
    opts.nonConformOnly ? eq(r.conform, false) : undefined,
    // HACCP-07 : relevés de sonde conformes résumés à part (`sensorReadingsByDay`), seuls les manuels et les écarts ici.
    opts.sensorExceptionsOnly
      ? sql`(${r.sensorId} IS NULL OR NOT ${r.conform} OR ${r.cancelledAt} IS NOT NULL OR ${r.correctiveAction} IS NOT NULL)`
      : undefined,
  );
};

export async function listReadings(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: ReadingFilter & { limit?: number; offset?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  return (
    dbx
      .select({
        reading: r,
        equipmentName: schema.equipment.name,
        equipmentKind: schema.equipment.kind,
        establishmentName: schema.establishments.name,
        by: readingAuthor,
      })
      .from(r)
      .innerJoin(schema.equipment, eq(schema.equipment.id, r.equipmentId))
      .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
      .leftJoin(schema.users, eq(schema.users.id, r.recordedBy))
      .leftJoin(schema.temperatureSensors, eq(schema.temperatureSensors.id, r.sensorId))
      .where(readingsWhere(ctx, establishmentIds, period, opts))
      // L'identifiant départage deux relevés de la même seconde : sinon une ligne pouvait paraître sur deux pages.
      .orderBy(desc(r.readAt), asc(schema.equipment.position), asc(r.id))
      .limit(opts.limit ?? 5000)
      .offset(opts.offset ?? 0)
  );
}

/**
 * C01-068 : comptes d'une période sans lire les lignes. Avec des sondes (un relevé tous les quarts d'heure et par équipement),
 * les pages s'arrêtaient aux 5 000 derniers relevés et annonçaient ce nombre comme un total.
 */
export async function readingCounts(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: ReadingFilter = {},
  dbx: DB = defaultDb,
): Promise<{ total: number; nonConform: number; cancelled: number }> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return { total: 0, nonConform: 0, cancelled: 0 };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  const [n] = await dbx
    .select({
      total: sql<number>`count(*)::int`,
      nonConform: sql<number>`(count(*) FILTER (WHERE ${r.cancelledAt} IS NULL AND NOT ${r.conform}))::int`,
      cancelled: sql<number>`(count(*) FILTER (WHERE ${r.cancelledAt} IS NOT NULL))::int`,
    })
    .from(r)
    .where(readingsWhere(ctx, establishmentIds, period, opts));
  return n!;
}

/**
 * Relevés de sonde conformes, résumés par jour et par équipement (HACCP-07) : nombre, minimum, maximum. Les relevés hors
 * plage, annulés ou avec une action restent détaillés (`listReadings` avec `sensorExceptionsOnly`).
 */
export async function sensorReadingsByDay(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  const day = sql<string>`${serviceDayOf(r.readAt)}::text`;
  return dbx
    .select({
      day,
      equipmentName: schema.equipment.name,
      n: sql<number>`count(*)::int`,
      min: sql<string>`min(${r.temperature})::text`,
      max: sql<string>`max(${r.temperature})::text`,
    })
    .from(r)
    .innerJoin(schema.equipment, eq(schema.equipment.id, r.equipmentId))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        serviceDayBetween(r.readAt, period.from, period.to),
        sql`${r.sensorId} IS NOT NULL AND ${r.conform} AND ${r.cancelledAt} IS NULL AND ${r.correctiveAction} IS NULL`,
      ),
    )
    .groupBy(day, schema.equipment.name, schema.equipment.position)
    .orderBy(day, asc(schema.equipment.position), schema.equipment.name);
}

/**
 * Relevés non annulés d'une période, résumés par équipement : nombre, plus basse, plus haute, hors limites, et nombre au-dessus
 * de `seuil`. Compté par la base (C12-112) : avec des sondes, les 5 000 derniers relevés ne couvraient que quelques jours.
 */
export async function readingsByEquipment(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { seuil?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings,
    Q = schema.equipment,
    E = schema.establishments;
  return dbx
    .select({
      equipmentId: Q.id,
      equipmentName: Q.name,
      establishmentName: E.name,
      n: sql<number>`count(*)::int`,
      min: sql<string>`min(${r.temperature})::text`,
      max: sql<string>`max(${r.temperature})::text`,
      // Dernière fois où la plus haute température a été relevée.
      maxAt: sql<string>`(array_agg(${r.readAt} ORDER BY ${r.temperature} DESC, ${r.readAt} DESC))[1]::text`,
      nonConform: sql<number>`(count(*) FILTER (WHERE NOT ${r.conform}))::int`,
      // Dernier relevé hors limites (null : aucun).
      lastBad: sql<
        string | null
      >`((array_agg(${r.temperature} ORDER BY ${r.readAt} DESC) FILTER (WHERE NOT ${r.conform}))[1])::text`,
      lastBadAt: sql<string | null>`(max(${r.readAt}) FILTER (WHERE NOT ${r.conform}))::text`,
      above: sql<number>`${opts.seuil ? sql`(count(*) FILTER (WHERE ${r.temperature} > ${opts.seuil}::numeric))::int` : sql`0`}`,
    })
    .from(r)
    .innerJoin(Q, eq(Q.id, r.equipmentId))
    .innerJoin(E, eq(E.id, r.establishmentId))
    .where(and(readingsWhere(ctx, establishmentIds, period, {}), isNull(r.cancelledAt)))
    .groupBy(Q.id, E.id)
    .orderBy(E.name, asc(Q.position), Q.name);
}

export type RoundItem = {
  equipment: typeof schema.equipment.$inferSelect;
  todayCount: number;
  expected: number;
  last: { temperature: string; readAt: Date; conform: boolean; by: string } | null;
};

/** Tournée du jour (journée de service, 4 h à 4 h) : équipements suivis, relevés faits aujourd'hui et dernier relevé. */
export async function todayRound(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<RoundItem[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const eqs = (await listEquipment(ctx, [establishmentId], {}, dbx)).filter((e) => e.tempTracked);
  if (!eqs.length) return [];
  const r = schema.temperatureReadings;
  const today = serviceDay(now);
  const counts = await dbx
    .select({ id: r.equipmentId, n: sql<number>`count(*)::int` })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        isNull(r.cancelledAt),
        serviceDayIs(r.readAt, today),
        countsAsRound(r),
      ),
    )
    .groupBy(r.equipmentId);
  // Dernier relevé par équipement (PERF-09) : la fenêtre des dernières 24 h suffit presque toujours, seuls les équipements
  // sans relevé récent sont cherchés plus loin. Même résultat que de chercher tout de suite dans tout l'historique : avec le
  // filtre d'isolation, la base relisait alors tous les relevés de chaque équipement (audit vitesse 360°, tour 29).
  const mine = and(
    eq(r.organizationId, ctx.organizationId),
    eq(r.establishmentId, establishmentId),
    isNull(r.cancelledAt),
  );
  const lastOf = (ids: string[], when: SQL | undefined) =>
    dbx
      .selectDistinctOn([r.equipmentId], { id: r.id, equipmentId: r.equipmentId })
      .from(r)
      .where(and(mine, inArray(r.equipmentId, ids), when))
      .orderBy(r.equipmentId, desc(r.readAt));
  const eqIds = eqs.map((e) => e.id);
  const recent = await lastOf(eqIds, gte(r.readAt, new Date(now.getTime() - 86_400_000)));
  const missing = eqIds.filter((id) => !recent.some((x) => x.equipmentId === id));
  const lastIds = [...recent, ...(missing.length ? await lastOf(missing, undefined) : [])].map((x) => x.id);
  const last = !lastIds.length
    ? []
    : await dbx
        .select({
          id: r.equipmentId,
          temperature: r.temperature,
          readAt: r.readAt,
          conform: r.conform,
          by: readingAuthor,
        })
        .from(r)
        .leftJoin(schema.users, eq(schema.users.id, r.recordedBy))
        .leftJoin(schema.temperatureSensors, eq(schema.temperatureSensors.id, r.sensorId))
        .where(inArray(r.id, lastIds));
  const c = new Map(counts.map((x) => [x.id, Number(x.n)]));
  const l = new Map(last.map((x) => [x.id, x]));
  return eqs.map((e) => {
    const x = l.get(e.id);
    return {
      equipment: e,
      todayCount: c.get(e.id) ?? 0,
      expected: e.readingsPerDay,
      last: x ? { temperature: x.temperature, readAt: x.readAt, conform: x.conform, by: x.by } : null,
    };
  });
}

/* ──────────────── Contrôles à réception ──────────────── */

export const DECISIONS = [
  { code: "accepte", label: "Livraison acceptée" },
  { code: "accepte_reserve", label: "Acceptée avec réserves" },
  { code: "refuse", label: "Livraison refusée" },
] as const;
export type Decision = (typeof DECISIONS)[number]["code"];
export const decisionLabel = (c: string) => DECISIONS.find((d) => d.code === c)?.label ?? c;

export const receptionSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  supplierId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Fournisseur invalide"),
  supplierName: optText(120),
  purchaseOrderId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Commande invalide"),
  deliveryNote: optText(80),
  truckTemperature: optTemp,
  vehicleClean: z.boolean().nullable().default(null),
  decision: z.enum(DECISIONS.map((d) => d.code) as [Decision, ...Decision[]], { message: "Décision invalide" }),
  correctiveAction: optText(1000),
  comment: optText(1000),
  /** Réception simplifiée (v0.350) : catégories livrées, état déclaré, problème et une température par catégorie. */
  goods: z
    .array(
      z.enum(RECEPTION_GOODS.map((g) => g.code) as [ReceptionGoods, ...ReceptionGoods[]], {
        message: "Catégorie de produits invalide",
      }),
    )
    .max(4)
    .default([])
    .transform((v) => RECEPTION_GOODS.map((g) => g.code).filter((c) => v.includes(c))),
  declaredConform: z.boolean().nullable().default(null),
  problem: optText(1000),
  temperatures: z.object({ frais: optTemp, surgele: optTemp, autres: optTemp }).partial().default({}),
  /** Correction historisée : le contrôle remplacé est annulé avec le motif, dans la même transaction. */
  replacesId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Contrôle à corriger invalide"),
  correctionReason: optText(300),
  lines: z
    .array(
      z.object({
        itemId: z
          .string()
          .optional()
          .nullable()
          .transform((v) => v || null)
          .refine((v) => v === null || isUuid(v), "Produit invalide"),
        /** Facultatif depuis v0.350 : un contrôle complémentaire sans nom prend le nom de sa catégorie (fin du blocage « Produit obligatoire »). */
        label: optText(160),
        category: z.enum(RECEPTION_CATEGORIES.map((c) => c.code) as [ReceptionCategory, ...ReceptionCategory[]], {
          message: "Catégorie invalide",
        }),
        temperature: optTemp,
        dlc: z
          .string()
          .optional()
          .nullable()
          .transform((v) => v || null)
          .refine((v) => v === null || isCalendarDay(v), "DLC invalide")
          .refine((v) => v === null || !dlcTropLoin(v), DLC_TROP_LOIN),
        lotNumber: optText(60),
        /** Quantité reçue en unité de stock (facultative) : avec un produit et une DLC, crée le lot à date limite du stock (v0.136). */
        quantity: z
          .string()
          .optional()
          .nullable()
          .transform((v) => typedNumber(v ?? "", "") || null)
          .refine(
            (v) => v === null || (/^\d{1,13}(\.\d{1,4})?$/.test(v) && Number(v) > 0),
            "Quantité invalide (ex. 2,5)",
          ),
        packagingOk: z.boolean().default(true),
        labelOk: z.boolean().default(true),
        note: optText(300),
      }),
    )
    .max(100, "100 contrôles au maximum")
    .default([]),
});
export type ReceptionInput = z.input<typeof receptionSchema>;

/** Conformité d'une ligne : température sous le maximum de sa catégorie, DLC non dépassée, emballage et étiquetage corrects. */
export function receptionLineCheck(
  l: {
    category: ReceptionCategory;
    temperature: string | null;
    dlc: string | null;
    packagingOk: boolean;
    labelOk: boolean;
  },
  day: string,
) {
  const max = RECEPTION_CATEGORIES.find((c) => c.code === l.category)!.max;
  const problems: string[] = [];
  if (max !== null && l.temperature === null) problems.push("température manquante");
  if (max !== null && l.temperature !== null && !isConform(l.temperature, null, max))
    problems.push("température trop élevée");
  if (l.dlc && dlcExpired(l.dlc, day)) problems.push("DLC dépassée");
  if (!l.packagingOk) problems.push("emballage abîmé");
  if (!l.labelOk) problems.push("étiquetage absent ou illisible");
  return { max, conform: problems.length === 0, problems };
}

/** Lignes enregistrées : une par catégorie livrée qui demande une température, puis les contrôles complémentaires. */
function receptionLines(data: z.output<typeof receptionSchema>) {
  const out: {
    itemId: string | null;
    label: string;
    category: ReceptionCategory;
    temperature: string | null;
    dlc: string | null;
    lotNumber: string | null;
    quantity: string | null;
    packagingOk: boolean;
    labelOk: boolean;
    note: string | null;
  }[] = [];
  for (const g of RECEPTION_GOODS) {
    if (!data.goods.includes(g.code) || !g.category) continue;
    const t = data.temperatures[g.code as "frais" | "surgele" | "autres"] ?? null;
    if (g.required && t === null) throw new HaccpError(`${g.tempLabel} : saisissez la température relevée.`);
    if (t === null) continue;
    out.push({
      itemId: null,
      label: receptionCategoryLabel(g.category),
      category: g.category,
      temperature: t,
      dlc: null,
      lotNumber: null,
      quantity: null,
      packagingOk: true,
      labelOk: true,
      note: null,
    });
  }
  for (const l of data.lines)
    out.push({
      ...l,
      label:
        l.label ??
        `Contrôle complémentaire : ${EXTRA_CONTROL_LABELS[l.category] ?? receptionCategoryLabel(l.category)}`,
    });
  return out;
}

export async function createReceptionControl(
  ctx: AccessContext,
  input: ReceptionInput,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  photoBytes: Uint8Array | null = null,
) {
  assertPermission(ctx, "haccp.record");
  const data = receptionSchema.parse(input);
  const photo = proofPhoto(photoBytes, "La photo de la livraison");
  await requireEstablishment(ctx, data.establishmentId, dbx);
  // C01-081 : un problème déclaré à la réception d'une commande s'enregistre même sans produit pointé ni température.
  const reported = !!data.purchaseOrderId && data.declaredConform === false && !!data.problem;
  if (!data.goods.length && !data.lines.length && !reported)
    throw new HaccpError("Cochez au moins une catégorie de produits livrés (frais, surgelé, sec ou autres).");
  let supplierName = data.supplierName;
  if (data.supplierId) {
    const [s] = await dbx
      .select()
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, data.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
    if (!s) throw new HaccpError("Fournisseur introuvable.", { code: "introuvable" });
    supplierName = s.name;
  }
  if (!supplierName) throw new HaccpError("Indiquez le fournisseur.");
  if (data.purchaseOrderId) {
    const [po] = await dbx
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.id, data.purchaseOrderId),
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        ),
      );
    if (!po || po.establishmentId !== data.establishmentId)
      throw new HaccpError("Commande introuvable pour cet établissement.", { code: "introuvable" });
    // HACCP-05 : viande hachée ou poisson frais dans la commande : leur température se relève à part (≤ 2 °C).
    if (data.goods.includes("frais") && data.decision !== "refuse") {
      const names = await dbx
        .select({ name: schema.purchaseItems.name })
        .from(schema.purchaseOrderLines)
        .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
        .where(
          and(
            eq(schema.purchaseOrderLines.orderId, po.id),
            eq(schema.purchaseItems.organizationId, ctx.organizationId),
          ),
        );
      const missing = strictColdCategories(names.map((n) => n.name)).filter(
        (c) => !data.lines.some((l) => l.category === c),
      );
      if (missing.length)
        throw new HaccpError(
          `${missing.map((c) => EXTRA_CONTROL_LABELS[c]).join(" et ")} dans la commande : ajoutez un contrôle complémentaire avec sa température (2 °C maximum).`,
        );
    }
  }
  const lines = receptionLines(data);
  const itemIds = [...new Set(lines.map((l) => l.itemId).filter((v): v is string => !!v))];
  if (itemIds.length) {
    const found = await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
      );
    if (found.length !== itemIds.length) throw new HaccpError("Un produit est introuvable.", { code: "introuvable" });
  }
  let replaced: typeof schema.receptionControls.$inferSelect | null = null;
  if (data.replacesId) {
    replaced = (await getReceptionControl(ctx, data.replacesId, dbx)).control;
    if (replaced.cancelledAt)
      throw new HaccpError("Ce contrôle est déjà annulé ou corrigé : corrigez sa dernière version.");
    if (replaced.establishmentId !== data.establishmentId)
      throw new HaccpError("Une correction reste dans le même établissement.");
    if (!data.correctionReason || data.correctionReason.length < 3)
      throw new HaccpError("Indiquez le motif de la correction.");
  }
  // HACCP-04 : une correction garde la date de la livraison ; la DLC se juge ce jour-là, pas le jour de la correction.
  const day = parisDay(replaced?.receivedAt ?? now);
  const checks = lines.map((l) => receptionLineCheck(l, day));
  const missingTemp = checks.findIndex((c) => c.problems.includes("température manquante"));
  if (missingTemp >= 0)
    throw new HaccpError(`${lines[missingTemp]!.label} : température obligatoire pour un produit frais ou surgelé.`);
  if (data.declaredConform === false && !data.problem)
    throw new HaccpError("Livraison non conforme : décrivez le problème constaté.");
  const conform = checks.every((c) => c.conform) && data.vehicleClean !== false && data.declaredConform !== false;
  if (!conform && !data.correctiveAction)
    throw new HaccpError(
      "Non-conformité constatée : indiquez l'action corrective (refus, reprise par le livreur, avoir demandé, produit isolé…).",
    );
  if (!conform && correctiveTextProblem(data.correctiveAction))
    throw new HaccpError(`Non-conformité constatée : ${correctiveTextProblem(data.correctiveAction)}`);
  if (!conform && data.decision === "accepte")
    throw new HaccpError(
      "Non-conformité constatée : choisissez « Accepter avec réserves » ou « Refuser la livraison ».",
    );
  return dbx.transaction(async (tx) => {
    // C01-004 : une correction reprend les lots créés par le contrôle corrigé au lieu d'en créer d'autres.
    const replacedLots = replaced ? await controlOwnLots(tx, ctx, replaced.id) : [];
    const [row] = await tx
      .insert(schema.receptionControls)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        supplierId: data.supplierId,
        supplierName,
        purchaseOrderId: data.purchaseOrderId,
        receivedAt: replaced?.receivedAt ?? now,
        deliveryNote: data.deliveryNote,
        truckTemperature: data.truckTemperature,
        vehicleClean: data.vehicleClean,
        conform,
        decision: data.decision,
        correctiveAction: data.correctiveAction,
        comment: data.comment,
        goods: data.goods,
        declaredConform: data.declaredConform,
        problem: data.problem,
        replacesId: replaced?.id ?? null,
        recordedBy: ctx.userId,
      })
      .returning();
    const lotIds =
      data.decision === "refuse" || !lines.length
        ? lines.map(() => null)
        : await linkReceptionLots(
            tx,
            ctx,
            data.establishmentId,
            data.purchaseOrderId,
            day,
            lines.map((l, i) => ({ ...l, conform: checks[i]!.conform })),
            replacedLots,
          );
    if (lines.length)
      await tx.insert(schema.receptionControlLines).values(
        lines.map((l, i) => ({
          organizationId: ctx.organizationId,
          controlId: row!.id,
          position: i + 1,
          itemId: l.itemId,
          label: l.label,
          category: l.category,
          temperature: l.temperature,
          tempMax: checks[i]!.max,
          dlc: l.dlc,
          lotNumber: l.lotNumber,
          quantity: l.quantity,
          stockLotId: lotIds[i] ?? null,
          packagingOk: l.packagingOk,
          labelOk: l.labelOk,
          conform: checks[i]!.conform,
          note: l.note,
        })),
      );
    if (photo)
      await tx.insert(schema.receptionControlPhotos).values({
        controlId: row!.id,
        organizationId: ctx.organizationId,
        data: photo.data,
        mime: photo.mime,
        size: photo.data.length,
      });
    else if (replaced) {
      // La photo du BL suit la correction : copiée, l'originale reste attachée au contrôle remplacé.
      const [old] = await tx
        .select()
        .from(schema.receptionControlPhotos)
        .where(
          and(
            eq(schema.receptionControlPhotos.controlId, replaced.id),
            eq(schema.receptionControlPhotos.organizationId, ctx.organizationId),
          ),
        );
      if (old)
        await tx.insert(schema.receptionControlPhotos).values({
          controlId: row!.id,
          organizationId: ctx.organizationId,
          data: old.data,
          mime: old.mime,
          size: old.size,
        });
    }
    if (replaced) {
      const [after] = await tx
        .update(schema.receptionControls)
        .set({
          cancelledAt: now,
          cancelledBy: ctx.userId,
          cancelReason: `Corrigé : ${data.correctionReason}`.slice(0, 300),
        })
        .where(
          and(
            eq(schema.receptionControls.id, replaced.id),
            eq(schema.receptionControls.organizationId, ctx.organizationId),
            isNull(schema.receptionControls.cancelledAt),
          ),
        )
        .returning();
      if (!after) throw new HaccpError("Ce contrôle vient d'être corrigé ou annulé : rechargez la page.");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reception_control.correct",
        entityType: "reception_control",
        entityId: replaced.id,
        before: replaced,
        after: { ...after, replacedBy: row!.id },
      });
      await closeOwnLots(
        tx,
        ctx,
        replacedLots.filter((l) => !lotIds.includes(l.id)),
      );
    }
    const chain = replaced ? await receptionChain(tx, ctx, replaced.id) : [];
    // Un salarié peut corriger sa saisie, mais seul un responsable clôt un écart (HX-01) : sinon l'écart reste à valider.
    if (replaced && conform && hasPermission(ctx, "haccp.manage"))
      await closeForCancelledSourceTx(tx, ctx, {
        source: "reception",
        sourceIds: chain,
        why: data.correctionReason!,
        label: "Contrôle corrigé, livraison conforme",
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reception_control.create",
      entityType: "reception_control",
      entityId: row!.id,
      after: { ...row, lines: lines.length, stockLots: lotIds.filter(Boolean).length, photo: !!photo },
    });
    // HX-03 (audit v0.610) : une livraison non conforme (réserves ou refus) entre au registre des écarts et prévient les
    // responsables. Une correction ne rouvre rien si la version corrigée avait déjà son écart.
    if (!conform && !(replaced && !replaced.conform && (await hasReceptionAction(tx, ctx, chain)))) {
      const bad = lines.flatMap((l, i) =>
        checks[i]!.conform ? [] : [`${l.label} (${checks[i]!.problems.join(", ") || "non conforme"})`],
      );
      const what = [
        ...bad,
        ...(data.vehicleClean === false ? ["véhicule sale"] : []),
        ...(data.problem ? [data.problem] : []),
      ].join(" ; ");
      await openCorrectiveActionTx(tx, {
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        source: "reception",
        sourceId: row!.id,
        dedupKey: `reception:${row!.id}`,
        title: `Livraison ${supplierName} : ${decisionLabel(data.decision).toLowerCase()}`,
        detail: `${what || "Non-conformité constatée"}. Action indiquée : ${data.correctiveAction!.replace(/\.+$/, "")}.`,
        detectedAt: replaced?.receivedAt ?? now,
        createdBy: ctx.userId,
      });
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId);
      await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "ecart_ouvert",
        title: `Livraison non conforme : ${supplierName}`.slice(0, 200),
        body: `${decisionLabel(data.decision)} · ${data.correctiveAction}`.slice(0, 300),
        href: `/haccp/actions-correctives?e=${data.establishmentId}`,
      });
    }
    return row!;
  });
}

/**
 * Relie chaque ligne contrôlée (produit + DLC) au lot à date limite du stock, sans double saisie (K-155) :
 * - livraison d'une commande : le lot déjà créé par la réception de la commande (même produit, même date) est repris ;
 * - sinon, avec une quantité : le lot est créé ici (DLC, n° de lot, reçu aujourd'hui) et tracé.
 * Une ligne non conforme ne crée pas de lot (produit refusé ou isolé) ; une livraison refusée n'en crée aucun.
 */
async function linkReceptionLots(
  dbx: DB,
  ctx: AccessContext,
  establishmentId: string,
  purchaseOrderId: string | null,
  day: string,
  lines: {
    itemId: string | null;
    dlc: string | null;
    lotNumber: string | null;
    quantity: string | null;
    conform: boolean;
  }[],
  reuse: readonly (typeof schema.stockExpiryLots.$inferSelect)[] = [],
): Promise<(string | null)[]> {
  const L = schema.stockExpiryLots;
  const out: (string | null)[] = [];
  for (const l of lines) {
    if (!l.itemId || !l.dlc || !l.conform) {
      out.push(null);
      continue;
    }
    if (purchaseOrderId) {
      const [lot] = await dbx
        .select({ id: L.id })
        .from(L)
        .innerJoin(schema.purchaseOrderLines, eq(schema.purchaseOrderLines.id, L.orderLineId))
        .where(
          and(
            eq(L.organizationId, ctx.organizationId),
            eq(schema.purchaseOrderLines.orderId, purchaseOrderId),
            eq(L.itemId, l.itemId),
            eq(L.expiresOn, l.dlc),
          ),
        )
        .limit(1);
      if (lot) {
        out.push(lot.id);
        continue;
      }
    }
    const same = reuse.find(
      (r) =>
        r.itemId === l.itemId &&
        r.expiresOn === l.dlc &&
        (r.lotNumber ?? null) === (l.lotNumber ?? null) &&
        (!l.quantity || toDecimal(r.quantity).eq(toDecimal(l.quantity))) &&
        !out.includes(r.id),
    );
    if (same) {
      out.push(same.id);
      continue;
    }
    if (!l.quantity) {
      out.push(null);
      continue;
    }
    const { itemId, dlc, quantity } = l;
    const lot = await dbx.transaction(async (tx) => {
      const [lot] = await tx
        .insert(L)
        .values({
          organizationId: ctx.organizationId,
          establishmentId,
          itemId,
          kind: "dlc",
          expiresOn: dlc,
          receivedOn: day,
          quantity,
          lotNumber: l.lotNumber,
          createdBy: ctx.userId,
        })
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "stock.expiry_lot.create",
        entityType: "stock_expiry_lot",
        entityId: lot!.id,
        after: { ...lot, origin: "controle_reception_haccp" },
      });
      return lot;
    });
    out.push(lot!.id);
  }
  return out;
}

/** Lots encore ouverts créés par ce contrôle (pas ceux d'une commande reçue dans Achats, qui ont leur propre suivi). */
async function controlOwnLots(tx: DB, ctx: AccessContext, controlId: string) {
  const L = schema.stockExpiryLots,
    RL = schema.receptionControlLines;
  const ids = (
    await tx
      .select({ id: RL.stockLotId })
      .from(RL)
      .where(and(eq(RL.controlId, controlId), eq(RL.organizationId, ctx.organizationId), isNotNull(RL.stockLotId)))
  ).map((x) => x.id!);
  if (!ids.length) return [];
  return tx
    .select()
    .from(L)
    .where(
      and(eq(L.organizationId, ctx.organizationId), inArray(L.id, ids), isNull(L.orderLineId), isNull(L.closedAt)),
    );
}

/** Contrôle annulé ou corrigé : ses lots mal saisis sortent des dates limites (motif « erreur »), jamais supprimés. */
async function closeOwnLots(tx: DB, ctx: AccessContext, lots: (typeof schema.stockExpiryLots.$inferSelect)[]) {
  const ids = lots.map((l) => l.id);
  await closeForSettledLotsTx(tx, ctx, ids, "contrôle à réception annulé ou corrigé");
  const L = schema.stockExpiryLots;
  for (const before of lots) {
    const [after] = await tx
      .update(L)
      .set({ closedReason: "erreur", closedAt: new Date(), closedBy: ctx.userId })
      .where(and(eq(L.id, before.id), isNull(L.closedAt)))
      .returning();
    if (after)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "stock.expiry_lot.close",
        entityType: "stock_expiry_lot",
        entityId: before.id,
        before,
        after: { ...after, origin: "controle_reception_annule_ou_corrige" },
      });
  }
}

/** Toutes les versions corrigées d'un même contrôle, de la plus récente à la première. */
async function receptionChain(tx: DB, ctx: AccessContext, id: string): Promise<string[]> {
  const RC = schema.receptionControls;
  const out: string[] = [];
  for (let cur: string | null = id; cur && !out.includes(cur);) {
    out.push(cur);
    const [p]: { prev: string | null }[] = await tx
      .select({ prev: RC.replacesId })
      .from(RC)
      .where(and(eq(RC.id, cur), eq(RC.organizationId, ctx.organizationId)));
    cur = p?.prev ?? null;
  }
  return out;
}

async function hasReceptionAction(tx: DB, ctx: AccessContext, controlIds: string[]) {
  const CA = schema.haccpCorrectiveActions;
  const [a] = await tx
    .select({ id: CA.id })
    .from(CA)
    .where(and(eq(CA.organizationId, ctx.organizationId), eq(CA.source, "reception"), inArray(CA.sourceId, controlIds)))
    .limit(1);
  return !!a;
}

export async function cancelReceptionControl(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  const c = await getReceptionControl(ctx, id, dbx);
  if (c.control.cancelledAt) throw new HaccpError("Ce contrôle est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.receptionControls)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.receptionControls.id, id), isNull(schema.receptionControls.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce contrôle est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "reception_control.cancel",
      entityType: "reception_control",
      entityId: id,
      before: c.control,
      after: row,
    });
    await closeForCancelledSourceTx(tx, ctx, {
      source: "reception",
      sourceIds: await receptionChain(tx, ctx, id),
      why,
    });
    await closeOwnLots(tx, ctx, await controlOwnLots(tx, ctx, id));
  });
}

export async function getReceptionControl(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(id)) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select({
      control: schema.receptionControls,
      by: schema.users.displayName,
      establishmentName: schema.establishments.name,
    })
    .from(schema.receptionControls)
    .innerJoin(schema.users, eq(schema.users.id, schema.receptionControls.recordedBy))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.receptionControls.establishmentId))
    .where(and(eq(schema.receptionControls.id, id), eq(schema.receptionControls.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.control.establishmentId, dbx);
  const lines = await dbx
    .select()
    .from(schema.receptionControlLines)
    .where(eq(schema.receptionControlLines.controlId, id))
    .orderBy(asc(schema.receptionControlLines.position));
  const [ph] = await dbx
    .select({ id: schema.receptionControlPhotos.controlId })
    .from(schema.receptionControlPhotos)
    .where(eq(schema.receptionControlPhotos.controlId, id));
  const [next] = await dbx
    .select({ id: schema.receptionControls.id })
    .from(schema.receptionControls)
    .where(
      and(eq(schema.receptionControls.replacesId, id), eq(schema.receptionControls.organizationId, ctx.organizationId)),
    );
  return { ...row, lines, hasPhoto: !!ph, replacedById: next?.id ?? null };
}

/** Photo d'un contrôle à réception, pour les personnes qui ont accès à l'établissement. */
export async function readReceptionPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const r = await getReceptionControl(ctx, id, dbx);
  if (!r.hasPhoto) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select({ data: schema.receptionControlPhotos.data, mime: schema.receptionControlPhotos.mime })
    .from(schema.receptionControlPhotos)
    .where(
      and(
        eq(schema.receptionControlPhotos.controlId, id),
        eq(schema.receptionControlPhotos.organizationId, ctx.organizationId),
      ),
    );
  if (!p) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  return p;
}

export async function listReceptionControls(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 2000,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const c = schema.receptionControls;
  return dbx
    .select({
      control: c,
      by: schema.users.displayName,
      establishmentName: schema.establishments.name,
      lines: sql<number>`(select count(*)::int from ${schema.receptionControlLines} l where l.control_id = ${c.id})`,
      nonConformLines: sql<number>`(select count(*)::int from ${schema.receptionControlLines} l where l.control_id = ${c.id} and not l.conform)`,
    })
    .from(c)
    .innerJoin(schema.users, eq(schema.users.id, c.recordedBy))
    .innerJoin(schema.establishments, eq(schema.establishments.id, c.establishmentId))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        inArray(c.establishmentId, establishmentIds),
        serviceDayBetween(c.receivedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(c.receivedAt))
    .limit(limit);
}

const ID_BATCH = 5000;

/**
 * Lignes de plusieurs contrôles à réception en une requête (HACCP-06, dossier PDF et lien contrôleur) : les contrôles
 * viennent de `listReceptionControls`, déjà filtrés par organisation et établissements autorisés.
 */
export async function receptionLinesFor<T extends { control: { id: string; organizationId: string } }>(
  rows: readonly T[],
  dbx: DB = defaultDb,
): Promise<(T & { lines: (typeof schema.receptionControlLines.$inferSelect)[] })[]> {
  if (!rows.length) return [];
  const L = schema.receptionControlLines;
  const by = new Map<string, (typeof L.$inferSelect)[]>();
  // Par paquets : PostgreSQL refuse plus de 65 535 paramètres dans une requête.
  for (let i = 0; i < rows.length; i += ID_BATCH) {
    const lines = await dbx
      .select()
      .from(L)
      .where(
        and(
          eq(L.organizationId, rows[0]!.control.organizationId),
          inArray(
            L.controlId,
            rows.slice(i, i + ID_BATCH).map((r) => r.control.id),
          ),
        ),
      )
      .orderBy(asc(L.controlId), asc(L.position));
    for (const l of lines) {
      const known = by.get(l.controlId);
      if (known) known.push(l);
      else by.set(l.controlId, [l]);
    }
  }
  return rows.map((r) => ({ ...r, lines: by.get(r.control.id) ?? [] }));
}

/** Contrôles qui ont une photo du bon de livraison, parmi ceux de `listReceptionControls` (déjà filtrés). */
export async function receptionPhotosFor(
  rows: readonly { control: { id: string; organizationId: string } }[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  const out = new Set<string>();
  const P = schema.receptionControlPhotos;
  for (let i = 0; i < rows.length; i += ID_BATCH) {
    const found = await dbx
      .select({ id: P.controlId })
      .from(P)
      .where(
        and(
          eq(P.organizationId, rows[0]!.control.organizationId),
          inArray(
            P.controlId,
            rows.slice(i, i + ID_BATCH).map((r) => r.control.id),
          ),
        ),
      );
    for (const f of found) out.add(f.id);
  }
  return out;
}

/* ──────────────── Tableau de bord ──────────────── */

export type ModuleStat = { last: Date | null; total: number; freshness: Freshness };
export type HaccpEstablishmentStatus = {
  establishmentId: string;
  name: string;
  temperatures: Omit<ModuleStat, "total">;
  receptions: ModuleStat;
  /** Tournée du jour : relevés attendus et faits (équipements suivis). */
  today: { equipment: number; expected: number; done: number; missing: string[] };
  nonConform7d: number;
  /** Même total, registre par registre. */
  nonConform: { temperatures: number; receptions: number };
};

/** Nombre de relevés de chaque établissement depuis le début : lu par le seul Suivi, qui l'affiche. */
export async function temperatureTotals(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return new Map<string, number>();
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const r = schema.temperatureReadings;
  const rows = await dbx
    .select({ id: r.establishmentId, n: sql<number>`count(*)::int` })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        isNull(r.cancelledAt),
      ),
    )
    .groupBy(r.establishmentId);
  return new Map(rows.map((x) => [x.id, x.n]));
}

export async function haccpDashboard(
  ctx: AccessContext,
  establishmentIds: string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<HaccpEstablishmentStatus[]> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  const ests = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        inArray(schema.establishments.id, establishmentIds),
      ),
    )
    .orderBy(asc(schema.establishments.name));
  const r = schema.temperatureReadings,
    c = schema.receptionControls;
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const out: HaccpEstablishmentStatus[] = [];
  for (const e of ests) {
    await requireEstablishment(ctx, e.id, dbx);
    const [t] = await dbx
      .select({ last: r.readAt })
      .from(r)
      .where(and(eq(r.organizationId, ctx.organizationId), eq(r.establishmentId, e.id), isNull(r.cancelledAt)))
      .orderBy(desc(r.readAt))
      .limit(1);
    const [rc] = await dbx
      .select({ last: sql<Date | null>`max(${c.receivedAt})`, total: sql<number>`count(*)::int` })
      .from(c)
      .where(and(eq(c.establishmentId, e.id), isNull(c.cancelledAt)));
    const [nc1] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(r)
      .where(
        and(
          eq(r.establishmentId, e.id),
          isNull(r.cancelledAt),
          eq(r.conform, false),
          gte(r.readAt, since),
          lte(r.readAt, now),
        ),
      );
    const [nc2] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(c)
      .where(
        and(
          eq(c.establishmentId, e.id),
          isNull(c.cancelledAt),
          eq(c.conform, false),
          gte(c.receivedAt, since),
          lte(c.receivedAt, now),
        ),
      );
    const round = await todayRound(ctx, e.id, now, dbx);
    const toDate = (v: Date | string | null) => (v ? new Date(v) : null);
    const tl = toDate(t?.last ?? null),
      rl = toDate(rc!.last);
    out.push({
      establishmentId: e.id,
      name: e.name,
      temperatures: { last: tl, freshness: freshness(tl, now) },
      receptions: { last: rl, total: Number(rc!.total), freshness: freshness(rl, now) },
      today: {
        equipment: round.length,
        expected: round.reduce((s, x) => s + x.expected, 0),
        done: round.reduce((s, x) => s + Math.min(x.todayCount, x.expected), 0),
        missing: round.filter((x) => x.todayCount < x.expected).map((x) => x.equipment.name),
      },
      nonConform7d: Number(nc1!.n) + Number(nc2!.n),
      nonConform: { temperatures: Number(nc1!.n), receptions: Number(nc2!.n) },
    });
  }
  return out;
}

/** Listes de choix pour la saisie à réception (noms seulement, aucune donnée d'achat) : accessibles à qui fait les contrôles. */
export async function receptionChoices(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const [suppliers, items] = await Promise.all([
    dbx
      .select({ id: schema.suppliers.id, name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt)))
      .orderBy(asc(schema.suppliers.name)),
    dbx
      .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name })
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
      .orderBy(asc(schema.purchaseItems.name)),
  ]);
  // Fournisseurs saisis à la main lors des réceptions précédentes (sans fiche Achats) : proposés dans la liste.
  const known = new Set(suppliers.map((x) => x.name.toLowerCase()));
  const free = await dbx
    .selectDistinct({ name: schema.receptionControls.supplierName })
    .from(schema.receptionControls)
    .where(
      and(
        eq(schema.receptionControls.organizationId, ctx.organizationId),
        isNull(schema.receptionControls.supplierId),
        isNull(schema.receptionControls.cancelledAt),
      ),
    )
    .orderBy(asc(schema.receptionControls.supplierName))
    // C01-099 : à 50, les fournisseurs de la fin de l'alphabet n'étaient jamais proposés.
    .limit(500);
  return { suppliers, items, otherSuppliers: free.map((f) => f.name).filter((n) => !known.has(n.toLowerCase())) };
}
