/**
 * Thermomètres et vérification mensuelle dans l'eau glacée (v0.399).
 * - Liste des thermomètres de l'établissement (responsable HACCP) ; jamais supprimés, retirés avec leurs vérifications.
 * - Vérification par l'équipe (haccp.record) : valeur lue, écart à 0 °C, conforme si |écart| ≤ 1 °C.
 *   Hors tolérance, ce qui a été fait est obligatoire (retiré, recalé, remplacé) et une action corrective est inscrite,
 *   déjà close avec ce geste. « Remplacé » retire l'ancien et crée le nouveau, à vérifier à son tour.
 * - Rappel : thermomètre jamais vérifié, vérifié il y a plus de 30 jours ou non fiable → responsables HACCP prévenus
 *   (cloche, e-mail, téléphone selon leurs préférences), au plus une fois par semaine et par thermomètre.
 * Droits : assertPermission, filtrage organization_id, requireEstablishment, audit de chaque écriture.
 */
import { jourParis } from "@/lib/format/date-heure";
import { rangerParNom } from "@/lib/format/ordre";
import { serviceDayBetween } from "@/lib/db/service-day";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { parseTemperature } from "@/lib/haccp/rules";
import {
  THERMOMETER_KINDS,
  THERMO_ACTIONS,
  THERMO_REMIND_EVERY_DAYS,
  THERMO_TOLERANCE,
  thermoActionLabel,
  thermoStatus,
  type ThermoAction,
  type ThermoStatus,
  type ThermometerKind,
} from "@/lib/haccp/thermometers";
import { thermoCheck } from "@/lib/haccp/thermometer-check";
import { serviceDay } from "@/lib/haccp/service-time";
import type { Period } from "@/lib/finance";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification, settleNotifications, unreadReminders } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { motifSaisi } from "@/lib/format/motif";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => jourParis(d);
const fmtT = (v: string) => `${v.replace(".", ",").replace(/^-/, "−")} °C`;
const H = schema.haccpThermometers,
  C = schema.thermometerChecks;

export type ThermometerRow = {
  id: string;
  name: string;
  kind: string;
  createdAt: Date;
  lastReminderAt: Date | null;
  last: {
    id: string;
    at: Date;
    measured: string;
    deviation: string;
    conform: boolean;
    action: string | null;
    by: string;
  } | null;
  status: ThermoStatus;
  dueOn: string | null;
  daysLeft: number | null;
};

/** Thermomètres actifs de l'établissement avec leur dernière vérification et leur état (à jour, bientôt, à vérifier, non fiable). */
export async function listThermometers(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ThermometerRow[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return thermometersOf(dbx, ctx.organizationId, establishmentId, now);
}

async function thermometersOf(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  now: Date,
): Promise<ThermometerRow[]> {
  const list = await dbx
    .select({ id: H.id, name: H.name, kind: H.kind, createdAt: H.createdAt, lastReminderAt: H.lastReminderAt })
    .from(H)
    .where(and(eq(H.organizationId, organizationId), eq(H.establishmentId, establishmentId), isNull(H.archivedAt)))
    .orderBy(asc(H.name));
  if (!list.length) return [];
  const checks = await dbx
    .selectDistinctOn([C.thermometerId], {
      thermometerId: C.thermometerId,
      id: C.id,
      at: C.checkedAt,
      measured: C.measured,
      deviation: C.deviation,
      conform: C.conform,
      action: C.action,
      by: sql<string>`COALESCE(${C.performedBy}, ${schema.users.displayName})`,
    })
    .from(C)
    .innerJoin(schema.users, eq(schema.users.id, C.recordedBy))
    .where(
      and(
        eq(C.organizationId, organizationId),
        inArray(
          C.thermometerId,
          list.map((t) => t.id),
        ),
        isNull(C.cancelledAt),
      ),
    )
    .orderBy(C.thermometerId, desc(C.checkedAt));
  const byId = new Map(checks.map((c) => [c.thermometerId, c]));
  const today = parisDay(now);
  return rangerParNom(list, (t) => t.name).map((t) => {
    const c = byId.get(t.id);
    const last = c
      ? {
          id: c.id,
          at: c.at,
          measured: c.measured,
          deviation: c.deviation,
          conform: c.conform,
          action: c.action,
          by: c.by,
        }
      : null;
    // « Recalé » : le thermomètre reste non fiable jusqu'à une nouvelle vérification conforme.
    const st = thermoStatus(last ? { day: parisDay(last.at), conform: last.conform } : null, today);
    return { ...t, last, ...st };
  });
}

/** Nombre de thermomètres à vérifier ou non fiables (tuiles de l'accueil HACCP). */
export async function thermometersDue(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const rows = await listThermometers(ctx, establishmentId, now, dbx);
  return {
    total: rows.length,
    due: rows.filter((r) => r.status === "a_verifier").length,
    unreliable: rows.filter((r) => r.status === "non_fiable").length,
    soon: rows.filter((r) => r.status === "bientot").length,
  };
}

const thermoSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(2, "Nom du thermomètre : 2 caractères au moins").max(80),
  kind: z
    .enum(THERMOMETER_KINDS.map((k) => k.code) as [ThermometerKind, ...ThermometerKind[]], {
      message: "Type de thermomètre invalide",
    })
    .default("sonde"),
});

/** Ajoute un thermomètre (responsable HACCP). */
export async function addThermometer(ctx: AccessContext, input: z.input<typeof thermoSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const d = thermoSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(H)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        name: d.name,
        kind: d.kind,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "thermometer.create",
      entityType: "haccp_thermometer",
      entityId: row!.id,
      after: { name: d.name, kind: d.kind },
    });
    return row!;
  });
}

/** Retire un thermomètre de la liste (ses vérifications restent au registre). */
export async function retireThermometer(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  if (!isUuid(id)) throw new HaccpError("Thermomètre introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(H)
    .where(and(eq(H.id, id), eq(H.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Thermomètre introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  if (t.archivedAt) return;
  await dbx.transaction(async (tx) => {
    // Déjà retiré entre-temps par une vérification : sa date reste, elle sert à le remettre si la vérification est annulée.
    const [done] = await tx
      .update(H)
      .set({ archivedAt: new Date() })
      .where(and(eq(H.id, id), isNull(H.archivedAt)))
      .returning({ id: H.id });
    if (!done) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "thermometer.retire",
      entityType: "haccp_thermometer",
      entityId: id,
      after: { name: t.name },
    });
  });
}

/** Thermomètres retirés de l'établissement, du plus récent au plus ancien : un retrait par erreur se rattrape (tour 159). */
export async function listRetiredThermometers(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: H.id, name: H.name, kind: H.kind, archivedAt: H.archivedAt })
    .from(H)
    .where(
      and(eq(H.organizationId, ctx.organizationId), eq(H.establishmentId, establishmentId), isNotNull(H.archivedAt)),
    )
    .orderBy(desc(H.archivedAt))
    .limit(20);
}

/** Remet un thermomètre retiré dans la liste, avec ses vérifications : retiré non fiable, il revient non fiable. */
export async function restoreThermometer(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  if (!isUuid(id)) throw new HaccpError("Thermomètre introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(H)
    .where(and(eq(H.id, id), eq(H.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Thermomètre introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  if (!t.archivedAt) return;
  await refuserHomonyme(ctx, { quoi: "thermometre", establishmentId: t.establishmentId, name: t.name }, dbx, true);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(H)
      .set({ archivedAt: null })
      .where(and(eq(H.id, id), eq(H.organizationId, ctx.organizationId), isNotNull(H.archivedAt)))
      .returning({ id: H.id });
    if (!done) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "thermometer.restore",
      entityType: "haccp_thermometer",
      entityId: id,
      after: { name: t.name },
    });
  });
}

const checkSchema = z.object({
  thermometerId: z.string().uuid("Choisissez le thermomètre"),
  measured: z.string().trim().min(1, "Indiquez la valeur lue dans l'eau glacée").max(12),
  action: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || THERMO_ACTIONS.some((a) => a.code === v), "Action invalide"),
  comment: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => v || null),
  performedBy: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type ThermoCheckInput = z.input<typeof checkSchema>;

/**
 * Enregistre une vérification dans l'eau glacée. Hors tolérance : le geste fait est obligatoire et l'action corrective est
 * inscrite au registre (close avec ce geste) ; « retiré » et « remplacé » sortent le thermomètre de la liste.
 */
export async function recordThermometerCheck(
  ctx: AccessContext,
  input: ThermoCheckInput,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const d = checkSchema.parse(input);
  let measured: string;
  try {
    measured = parseTemperature(d.measured);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
  const [t] = await dbx
    .select()
    .from(H)
    .where(and(eq(H.id, d.thermometerId), eq(H.organizationId, ctx.organizationId)));
  if (!t || t.archivedAt) throw new HaccpError("Thermomètre introuvable ou retiré.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  const r = thermoCheck(measured);
  if (r.conform && d.action) throw new HaccpError("Thermomètre fiable : aucune action à indiquer.");
  if (!r.conform && !d.action)
    throw new HaccpError(
      `Écart de ${fmtT(r.deviation)} : au-delà de ${THERMO_TOLERANCE} °C, indiquez ce que vous avez fait du thermomètre.`,
    );
  const action = d.action as ThermoAction | null;

  return dbx.transaction(async (tx) => {
    // C01-199 : « remplacé » touché sur deux tablettes à la fois créait deux thermomètres neufs.
    const [cur] = await tx.select({ archivedAt: H.archivedAt }).from(H).where(eq(H.id, t.id)).for("update");
    if (!cur || cur.archivedAt)
      throw new HaccpError("Un collègue vient de retirer ou de remplacer ce thermomètre : rouvrez la page.");
    const [row] = await tx
      .insert(C)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: t.establishmentId,
        thermometerId: t.id,
        checkedAt: now,
        measured,
        deviation: r.deviation,
        conform: r.conform,
        action,
        comment: d.comment,
        performedBy: d.performedBy,
        recordedBy: ctx.userId,
      })
      .returning();
    let replacementId: string | null = null;
    if (!r.conform) {
      const who = d.performedBy ?? null;
      const ca = await openCorrectiveActionTx(tx, {
        organizationId: ctx.organizationId,
        establishmentId: t.establishmentId,
        source: "thermometre",
        sourceId: row!.id,
        dedupKey: `thermometre:${row!.id}`,
        title: `Thermomètre « ${t.name} » : ${fmtT(measured)} dans l'eau glacée (écart ${fmtT(r.deviation)})`,
        detail: `Vérification mensuelle : au-delà de ${THERMO_TOLERANCE} °C d'écart, les relevés faits avec ce thermomètre ne sont plus fiables.${who ? ` Vérifié par ${who}.` : ""}`,
        detectedAt: now,
        createdBy: ctx.userId,
      });
      await tx
        .update(schema.haccpCorrectiveActions)
        .set({
          actionTaken: `${thermoActionLabel(action)}${d.comment ? ` · ${d.comment}` : ""}`.slice(0, 1000),
          closedAt: now,
          closedBy: ctx.userId,
        })
        .where(and(eq(schema.haccpCorrectiveActions.id, ca), isNull(schema.haccpCorrectiveActions.closedAt)));
      // C01-085 : l'écart est clos par le geste de l'équipe ; sans ce message, le responsable ne savait pas que les relevés
      // faits avec ce thermomètre étaient à revoir.
      const managers = await membersWith(tx, ctx.organizationId, "haccp.manage", t.establishmentId, ctx.userId);
      await dispatchNotification(tx, ctx.organizationId, managers, {
        category: "hygiene",
        kind: "thermometre_a_verifier",
        title: `Thermomètre « ${t.name} » non fiable : écart de ${fmtT(r.deviation)}`,
        body: `${thermoActionLabel(action)}. Les températures relevées avec lui depuis sa dernière vérification sont à revoir.`,
        href: `/haccp/thermometres?e=${t.establishmentId}`,
      });
      if (action === "retire" || action === "remplace") {
        await tx.update(H).set({ archivedAt: now }).where(eq(H.id, t.id));
        if (action === "remplace") {
          const [n] = await tx
            .insert(H)
            .values({
              organizationId: ctx.organizationId,
              establishmentId: t.establishmentId,
              name: t.name,
              kind: t.kind,
              createdBy: ctx.userId,
            })
            .returning({ id: H.id });
          replacementId = n!.id;
        }
      }
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "thermometer.check",
      entityType: "thermometer_check",
      entityId: row!.id,
      after: {
        thermometer: t.name,
        measured,
        deviation: r.deviation,
        conform: r.conform,
        action,
        performedBy: d.performedBy,
        replacementId,
      },
    });
    return { id: row!.id, measured, deviation: r.deviation, conform: r.conform, action, replacementId };
  });
}

/** Annule une vérification saisie par erreur (responsable HACCP) : elle reste visible avec le motif. */
export async function cancelThermometerCheck(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Vérification introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Vérification introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.cancelledAt) throw new HaccpError("Vérification déjà annulée.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(C)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(C.id, id), isNull(C.cancelledAt)))
      .returning({ id: C.id });
    if (!done) throw new HaccpError("Vérification déjà annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "thermometer.check_cancel",
      entityType: "thermometer_check",
      entityId: id,
      after: { reason: why },
    });
    await closeForCancelledSourceTx(tx, ctx, { source: "thermometre", sourceIds: [id], why });
    // C01-086 : la vérification annulée avait retiré le thermomètre ; il revient dans la liste. Le neuf créé avec elle est
    // retiré s'il n'a jamais servi.
    if (row.action !== "retire" && row.action !== "remplace") return;
    const [back] = await tx
      .update(H)
      .set({ archivedAt: null })
      .where(
        and(eq(H.id, row.thermometerId), eq(H.organizationId, ctx.organizationId), eq(H.archivedAt, row.checkedAt)),
      )
      .returning({ id: H.id, name: H.name });
    if (!back) return;
    let removedId: string | null = null;
    if (row.action === "remplace") {
      const A = schema.auditLog;
      const [log] = await tx
        .select({ after: A.after })
        .from(A)
        .where(and(eq(A.organizationId, ctx.organizationId), eq(A.action, "thermometer.check"), eq(A.entityId, id)))
        .limit(1);
      const newId = (log?.after as { replacementId?: string | null } | undefined)?.replacementId;
      if (newId)
        removedId =
          (
            await tx
              .update(H)
              .set({ archivedAt: new Date() })
              .where(
                and(
                  eq(H.id, newId),
                  eq(H.organizationId, ctx.organizationId),
                  isNull(H.archivedAt),
                  sql`NOT EXISTS (SELECT 1 FROM ${C} k WHERE k.thermometer_id = ${newId})`,
                ),
              )
              .returning({ id: H.id })
          )[0]?.id ?? null;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "thermometer.restore",
      entityType: "haccp_thermometer",
      entityId: back.id,
      after: { name: back.name, cancelledCheckId: id, removedReplacementId: removedId },
    });
  });
}

/** Registre des vérifications sur une période (page, dossier PDF). Les annulées restent, avec leur motif. */
export async function listThermometerChecks(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { limit?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      id: C.id,
      establishmentId: C.establishmentId,
      thermometer: H.name,
      thermometerKind: H.kind,
      checkedAt: C.checkedAt,
      measured: C.measured,
      deviation: C.deviation,
      conform: C.conform,
      action: C.action,
      comment: C.comment,
      by: sql<string>`COALESCE(${C.performedBy}, ${schema.users.displayName})`,
      cancelledAt: C.cancelledAt,
      cancelReason: C.cancelReason,
    })
    .from(C)
    .innerJoin(H, eq(H.id, C.thermometerId))
    .innerJoin(schema.users, eq(schema.users.id, C.recordedBy))
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, establishmentIds),
        // La journée HACCP, comme l'historique : une vérification de 2 h du matin comptait un jour plus tard au dossier (C01-421).
        serviceDayBetween(C.checkedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(C.checkedAt))
    .limit(opts.limit ?? 500);
}

/** Titre d'un rappel de vérification, par opposition au message « non fiable : écart de … ». */
const estUnRappel = (title: string) => /à vérifier$/.test(title);

/**
 * Rappel mensuel (planificateur, toutes organisations) : thermomètre à vérifier ou non fiable → responsables HACCP de
 * l'établissement prévenus, au plus une fois tous les 7 jours par thermomètre. Renvoie le nombre de rappels envoyés.
 */
export async function runThermometerReminders(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const since = new Date(now.getTime() - THERMO_REMIND_EVERY_DAYS * 86_400_000);
  const estRows = await dbx
    .selectDistinct({ org: H.organizationId, est: H.establishmentId, estName: schema.establishments.name })
    .from(H)
    .innerJoin(schema.establishments, eq(schema.establishments.id, H.establishmentId))
    .where(
      and(
        isNull(H.archivedAt),
        organisationOuverte(H.organizationId), // C16-126 : rien ne part d'une société suspendue
        sql`(${H.lastReminderAt} IS NULL OR ${H.lastReminderAt} < ${since})`,
        // Un thermomètre ajouté aujourd'hui n'est rappelé que le lendemain (le temps de le vérifier).
        sql`${H.createdAt} < ${new Date(now.getTime() - 86_400_000)}`,
      ),
    );
  const suite = chacun("thermomètres");
  // Tous vérifiés ou retirés depuis (C16-130) : le rappel ne reste pas « non lu ».
  // C01-309 : « Thermomètre non fiable, relevés à revoir » porte le même genre. Ce n'est pas un rappel : il attend d'être lu.
  const unread = (await unreadReminders(dbx, "thermometre_a_verifier", now)).filter((w) => estUnRappel(w.title));
  for (const w of unread) {
    const est = w.est;
    if (!est || !w.href) continue;
    await suite.essayer(`établissement ${est}`, async () => {
      const list = await thermometersOf(dbx, w.org, est, now);
      if (!list.some((r) => r.status === "a_verifier" || r.status === "non_fiable"))
        await settleNotifications(dbx, w.org, { kinds: ["thermometre_a_verifier"], title: w.title, href: w.href! });
    });
  }
  let sent = 0;
  for (const e of estRows) {
    await suite.essayer(`établissement ${e.est}`, async () => {
      const names = (await thermometersOf(dbx, e.org, e.est, now)).filter(
        (r) =>
          (r.status === "a_verifier" || r.status === "non_fiable") &&
          r.createdAt.getTime() < now.getTime() - 86_400_000,
      );
      if (!names.some((r) => !r.lastReminderAt || r.lastReminderAt < since)) return;
      // C01-358 : personne ne vérifie un thermomètre pendant les congés ; le rappel part le jour de la réouverture.
      if (!(await openOnDay(dbx, e.est, serviceDay(now)))) return;
      const told = await ifSomeoneTold(dbx, async (tx) => {
        const who = await membersWith(tx, e.org, "haccp.manage", e.est);
        const href = `/haccp/thermometres?e=${e.est}`;
        // Le nouveau rappel nomme tous ceux à vérifier : il remplace le précédent, encore non lu (C16-141).
        for (const w of unread)
          if (w.org === e.org && w.href === href)
            await settleNotifications(tx, e.org, { kinds: ["thermometre_a_verifier"], title: w.title, href });
        const r = await dispatchNotification(tx, e.org, who, {
          category: "hygiene",
          kind: "thermometre_a_verifier",
          title:
            names.length > 1
              ? `${e.estName} : ${names.length} thermomètres à vérifier`
              : `${e.estName} : thermomètre « ${names[0]!.name} » à vérifier`,
          body: `${names.map((n) => `${n.name} (${n.status === "non_fiable" ? "non fiable" : n.last ? "plus d'un mois" : "jamais vérifié"})`).join(", ")}. Eau glacée, 3 minutes, la valeur doit être entre −1 et +1 °C.`,
          href,
        });
        // Personne ne l'a reçu : pas « rappelé », sinon le suivant attend une semaine (C16-201).
        mustReach(r);
        await tx
          .update(H)
          .set({ lastReminderAt: now })
          .where(
            inArray(
              H.id,
              names.map((n) => n.id),
            ),
          );
        return true;
      });
      if (told) sent++;
    });
  }
  suite.conclure();
  return sent;
}
