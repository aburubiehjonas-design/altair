/**
 * Registre des actions correctives HACCP (v0.136).
 * - Ouverture automatique (planificateur, sondes) : un écart = une ligne grâce à `dedup_key` (ON CONFLICT DO NOTHING).
 * - Clôture par l'équipe (haccp.record) avec l'action menée ; jamais supprimée ; tracée au journal d'audit.
 * - Le planning sert de calendrier d'ouverture : un jour sans personne au planning (alors que l'établissement en a un) est réputé fermé.
 * Rien ici n'est un seuil réglementaire : « à valider par un professionnel » (K-060).
 */
import { serviceDayBetween, serviceDayStart } from "@/lib/db/service-day";
import { and, eq, inArray, isNull, gt, desc, or, ne, isNotNull, sql, lt, gte, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, hasPermission, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { isImmediateAction, correctiveTextProblem, composeAction } from "@/lib/haccp/corrective-text";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { type CorrectiveSource } from "@/lib/haccp/automation";
import { lateAlertNote } from "@/lib/haccp/offline-time";
import { HaccpError } from "@/lib/haccp/errors";
import { openFromSettings } from "@/lib/haccp/opening";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type Tx, openCorrectiveActionTx, CA, isUuid } from "@/lib/services/haccp/haccp-corrective-commun";

/**
 * K-808 (chantier HACCP 23/12) : un contrôle saisi non conforme (huile, température produit, refroidissement, liste de contrôle) garde
 * l'action immédiate sur sa ligne ET ouvre une action corrective suivie, comme un relevé hors plage : les responsables
 * HACCP sont prévenus et la clôturent après vérification. Idempotent (une action par contrôle).
 */
export async function openRecordedNcTx(
  tx: Tx | DB,
  ctx: AccessContext,
  o: {
    establishmentId: string;
    source: Extract<CorrectiveSource, "huile" | "temperature_produit" | "refroidissement" | "liste_controle">;
    sourceId: string;
    title: string;
    action: string | null;
    href: string;
    detectedAt?: Date;
  },
): Promise<string> {
  const id = await openCorrectiveActionTx(tx, {
    organizationId: ctx.organizationId,
    establishmentId: o.establishmentId,
    source: o.source,
    sourceId: o.sourceId,
    dedupKey: `${o.source}:${o.sourceId}`,
    title: o.title,
    detail: `Action immédiate indiquée : ${o.action ?? "—"}. À clôturer par un responsable après vérification.`,
    detectedAt: o.detectedAt,
    createdBy: ctx.userId,
  });
  const who = await membersWith(tx, ctx.organizationId, "haccp.manage", o.establishmentId, ctx.userId);
  const late = o.detectedAt
    ? lateAlertNote(o.detectedAt, new Date(), o.source === "liste_controle" ? "Contrôlé" : "Mesuré")
    : null; // C16-325
  await dispatchNotification(tx, ctx.organizationId, who, {
    category: "hygiene",
    kind: `${o.source}_non_conforme`,
    title: o.title.slice(0, 200),
    body: `${late ? `${late}. ` : ""}Action indiquée : ${o.action ?? "—"}`,
    href: o.href,
  });
  return id;
}

/**
 * C01-003 : l'enregistrement à l'origine d'un écart vient d'être annulé (faute de frappe : 40 au lieu de 4,0) ou corrigé en
 * conforme. L'écart encore ouvert est clos avec le motif ; sans cela il était relancé à 2 h, 24 h et 72 h pour rien.
 * Rien n'est effacé : l'écart et sa raison de clôture restent au registre et au journal d'audit.
 */
export async function closeForCancelledSourceTx(
  tx: Tx | DB,
  ctx: AccessContext,
  o: { source: CorrectiveSource; sourceIds: string[]; why: string; label?: string },
): Promise<number> {
  if (!o.sourceIds.length) return 0;
  const open = await tx
    .select()
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, ctx.organizationId),
        eq(CA.source, o.source),
        inArray(CA.sourceId, o.sourceIds),
        isNull(CA.closedAt),
      ),
    );
  for (const before of open) {
    const [after] = await tx
      .update(CA)
      .set({
        actionTaken: `${o.label ?? "Enregistrement annulé"} : ${o.why}`.slice(0, 1000),
        closedAt: new Date(),
        closedBy: ctx.userId,
      })
      .where(and(eq(CA.id, before.id), isNull(CA.closedAt)))
      .returning();
    if (after)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "haccp_corrective.close_source_cancelled",
        entityType: "haccp_corrective_action",
        entityId: before.id,
        before,
        after,
      });
  }
  return open.length;
}

/**
 * C01-174 : lots périmés sortis du stock (jetés, rendus, écoulés, saisie erronée). Leur écart « DLC dépassée » demande
 * exactement ce geste ; il restait ouvert et relancé jusqu'à 72 h. Seul un responsable HACCP clôt un écart (HX-01) : fait
 * par quelqu'un d'autre, l'écart l'attend.
 */
export async function closeForSettledLotsTx(tx: Tx | DB, ctx: AccessContext, lotIds: string[], how: string) {
  if (!hasPermission(ctx, "haccp.manage")) return 0;
  return closeForCancelledSourceTx(tx, ctx, {
    source: "date_limite",
    sourceIds: lotIds,
    why: how,
    label: "Lot sorti du stock",
  });
}

/**
 * C16-275 : sonde ou frigo retiré, ou suivi coupé. L'écart « sonde muette » demandait encore de vérifier la pile, relances à la
 * direction comprises, pour un appareil qui n'est plus là. Un écart de température, lui, reste à juger.
 */
export async function closeForRetiredSensorsTx(tx: Tx | DB, ctx: AccessContext, sensorIds: string[], label: string) {
  return closeForCancelledSourceTx(tx, ctx, {
    source: "sonde_muette",
    sourceIds: sensorIds,
    why: "ses mesures ne sont plus attendues.",
    label,
  });
}

/** Même règle pour toutes les sondes d'un équipement. */
export async function closeForRetiredEquipmentTx(tx: Tx | DB, ctx: AccessContext, equipmentId: string, label: string) {
  const T = schema.temperatureSensors;
  const sensors = await tx
    .select({ id: T.id })
    .from(T)
    .where(and(eq(T.organizationId, ctx.organizationId), eq(T.equipmentId, equipmentId)));
  return closeForRetiredSensorsTx(
    tx,
    ctx,
    sensors.map((s) => s.id),
    label,
  );
}

export const manualSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  title: z.string().trim().min(3, "Décrivez l'écart constaté").max(200),
  detail: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/** Écart signalé par l'équipe (ex. produit suspect, rupture de la chaîne du froid constatée). */
export async function reportCorrectiveAction(
  ctx: AccessContext,
  input: z.input<typeof manualSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = manualSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const id = await openCorrectiveActionTx(tx, {
      organizationId: ctx.organizationId,
      establishmentId: data.establishmentId,
      source: "manuel",
      dedupKey: null,
      title: data.title,
      detail: data.detail,
      createdBy: ctx.userId,
    });
    // C01-323 : seul l'écart écrit à la main ne prévenait personne avant la relance des 2 h.
    await dispatchNotification(
      tx,
      ctx.organizationId,
      await membersWith(tx, ctx.organizationId, "haccp.manage", data.establishmentId, ctx.userId),
      {
        category: "hygiene",
        kind: "ecart_ouvert",
        title: `Écart signalé : ${data.title}`.slice(0, 200),
        body: data.detail ?? "Signalé par l'équipe : dites ce qui a été fait.",
        href: `/haccp/actions-correctives?e=${data.establishmentId}`,
      },
    );
    return id;
  });
}

export type TreatInput = { immediateAction?: string | null; actionTaken: string };

/** Les écarts de température ne se closent qu'une fois revenus dans la plage, sauf produits jetés ou mis dans un autre froid. */
const BACK_IN_RANGE_SOURCES = new Set(["releve_hors_plage", "sonde_hors_plage"]);
const NO_RANGE_NEEDED = new Set(["jetes", "deplaces"]);

function parseTreat(input: TreatInput | string) {
  const raw = typeof input === "string" ? { actionTaken: input } : input;
  // Le navigateur envoie chaque retour à la ligne sur deux caractères : un texte plein perdait sa fin (C01-286).
  const text = (raw.actionTaken ?? "").replace(/\r\n/g, "\n").trim();
  const immediate = raw.immediateAction ? String(raw.immediateAction) : null;
  if (immediate && !isImmediateAction(immediate)) throw new HaccpError("Mesure immédiate inconnue : rouvrez la page.");
  const problem = correctiveTextProblem(text);
  if (problem) throw new HaccpError(problem);
  return { immediate, text: text.slice(0, 1000) };
}

async function loadOpenAction(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Action corrective introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select()
    .from(CA)
    .where(and(eq(CA.id, id), eq(CA.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Action corrective introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.closedAt) throw new HaccpError("Cette action corrective est déjà close.");
  return row;
}

/** Hors plage : un relevé conforme du même équipement, après l'écart, est exigé avant la clôture (sauf produits jetés ou déplacés). */
async function assertBackInRange(dbx: DB, row: typeof CA.$inferSelect, immediate: string | null) {
  if (!BACK_IN_RANGE_SOURCES.has(row.source) || !row.sourceId) return;
  if (immediate && NO_RANGE_NEEDED.has(immediate)) return;
  const R = schema.temperatureReadings;
  const [src] = await dbx
    .select({ eq: R.equipmentId, at: R.readAt, name: schema.equipment.name })
    .from(R)
    .innerJoin(schema.equipment, eq(schema.equipment.id, R.equipmentId))
    .where(and(eq(R.id, row.sourceId), eq(R.organizationId, row.organizationId)));
  if (!src) return;
  // Sonde (C01-080) : un seul écart couvre tout l'épisode, c'est donc la dernière mesure qui compte. Une mesure bonne entre
  // deux mauvaises laissait clore l'écart d'un froid encore en panne. Relevé à la main : chaque mauvais relevé a son écart.
  const probe = row.source === "sonde_hors_plage";
  const [ok] = await dbx
    .select({ conform: R.conform })
    .from(R)
    .where(
      and(
        eq(R.organizationId, row.organizationId),
        eq(R.equipmentId, src.eq),
        gt(R.readAt, src.at),
        probe ? undefined : eq(R.conform, true),
        isNull(R.cancelledAt),
      ),
    )
    .orderBy(desc(R.readAt))
    .limit(1);
  if (!ok?.conform)
    throw new HaccpError(
      `${src.name} : pas encore de relevé revenu dans la plage. Faites un nouveau relevé, ou choisissez « Produits jetés » ou « Produits mis dans un autre froid ».`,
    );
}

/**
 * Traiter un écart (HX-01, audit v0.610).
 * - Responsable HACCP (haccp.manage) : l'écart est clos tout de suite, avec la mesure et l'action menée.
 * - Salarié (haccp.record) : l'action est proposée ; l'écart reste ouvert « à valider » jusqu'à la décision d'un responsable.
 * Texte vide de sens (« ok », « vu. », « rien ») refusé ; hors plage : retour dans la plage exigé (voir assertBackInRange).
 */
export async function closeCorrectiveAction(
  ctx: AccessContext,
  id: string,
  input: TreatInput | string,
  dbx: DB = defaultDb,
): Promise<{ closed: boolean }> {
  assertPermission(ctx, "haccp.record");
  const { immediate, text } = parseTreat(input);
  const row = await loadOpenAction(ctx, id, dbx);
  const manager = hasPermission(ctx, "haccp.manage");
  if (manager) await assertBackInRange(dbx, row, immediate);
  return dbx.transaction(async (tx) => {
    const now = new Date();
    const set = manager
      ? {
          immediateAction: immediate,
          actionTaken: composeAction(immediate, text),
          closedAt: now,
          closedBy: ctx.userId,
          refusalNote: null,
        }
      : {
          immediateAction: immediate,
          proposedAction: text,
          proposedAt: now,
          proposedBy: ctx.userId,
          refusalNote: null,
        };
    const [after] = await tx
      .update(CA)
      .set(set)
      .where(
        and(
          eq(CA.id, id),
          isNull(CA.closedAt),
          // Appli HACCP, tour 15 : la proposition d'un collègue attend sa réponse, une autre tablette ne l'efface pas.
          manager ? undefined : or(isNull(CA.proposedAt), eq(CA.proposedBy, ctx.userId)),
        ),
      )
      .returning();
    if (!after) {
      const [cur] = await tx.select({ closedAt: CA.closedAt }).from(CA).where(eq(CA.id, id));
      throw new HaccpError(
        cur?.closedAt
          ? "Cette action corrective est déjà close."
          : "Un collègue a déjà proposé une action pour cet écart : elle attend la réponse du responsable.",
      );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: manager ? "haccp_corrective.close" : "haccp_corrective.propose",
      entityType: "haccp_corrective_action",
      entityId: id,
      before: row,
      after,
    });
    if (manager) await settleProposal(tx, row);
    else {
      const who = await membersWith(tx, ctx.organizationId, "haccp.manage", row.establishmentId, ctx.userId);
      await dispatchNotification(tx, ctx.organizationId, who, {
        category: "hygiene",
        kind: "ecart_a_valider",
        title: `Écart à valider : ${row.title}`.slice(0, 200),
        body: composeAction(immediate, text).slice(0, 1000),
        href: `/haccp/actions-correctives?e=${row.establishmentId}`,
      });
    }
    return { closed: manager };
  });
}

/** Proposition traitée : son alerte n'est plus « non lue », sauf si un autre écart de même titre attend encore ici. */
async function settleProposal(tx: Parameters<typeof settleNotifications>[0], row: typeof CA.$inferSelect) {
  const [waiting] = await tx
    .select({ id: CA.id })
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, row.organizationId),
        eq(CA.establishmentId, row.establishmentId),
        eq(CA.title, row.title),
        ne(CA.id, row.id),
        isNotNull(CA.proposedAt),
        isNull(CA.closedAt),
      ),
    )
    .limit(1);
  if (!waiting)
    await settleNotifications(tx, row.organizationId, {
      kinds: ["ecart_a_valider"],
      title: `Écart à valider : ${row.title}`,
      href: `/haccp/actions-correctives?e=${row.establishmentId}`,
    });
}

/**
 * Décision du responsable sur une action proposée : « Valider » clôt l'écart avec l'action proposée ; « Refuser » efface la
 * proposition (gardée au journal d'audit) avec un motif, l'écart reste à traiter et l'auteur est prévenu.
 */
export async function decideCorrectiveAction(
  ctx: AccessContext,
  id: string,
  decision: "valider" | "refuser",
  note?: string | null,
  dbx: DB = defaultDb,
  /** Date de la proposition affichée : l'employé peut la réécrire pendant que le responsable la lit (C01-291). */
  lue: string | null = null,
) {
  assertPermission(ctx, "haccp.manage");
  const row = await loadOpenAction(ctx, id, dbx);
  if (!row.proposedAt || !row.proposedAction || !row.proposedBy)
    throw new HaccpError("Aucune action proposée pour cet écart : traitez-le directement.");
  if (lue && row.proposedAt.toISOString() !== lue)
    throw new HaccpError("La proposition vient d'être modifiée. Relisez-la, puis décidez.");
  const why = (note ?? "").trim();
  if (decision === "refuser" && why.length < 5)
    throw new HaccpError("Dites pourquoi vous refusez (ex. produits à jeter).");
  if (decision === "valider") await assertBackInRange(dbx, row, row.immediateAction);
  await dbx.transaction(async (tx) => {
    const set =
      decision === "valider"
        ? {
            actionTaken: composeAction(row.immediateAction, row.proposedAction!),
            closedAt: new Date(),
            closedBy: ctx.userId,
          }
        : {
            immediateAction: null,
            proposedAction: null,
            proposedAt: null,
            proposedBy: null,
            refusalNote: why.slice(0, 500),
          };
    const [after] = await tx
      .update(CA)
      .set(set)
      // Seulement la proposition lue : une autre, arrivée entre-temps, n'est ni validée ni refusée à sa place.
      .where(and(eq(CA.id, id), isNull(CA.closedAt), eq(CA.proposedAt, row.proposedAt!)))
      .returning();
    if (!after) throw new HaccpError("Cette action corrective vient de changer : rouvrez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: decision === "valider" ? "haccp_corrective.validate" : "haccp_corrective.refuse",
      entityType: "haccp_corrective_action",
      entityId: id,
      before: row,
      after,
    });
    await settleProposal(tx, row);
    if (decision === "refuser" && row.proposedBy !== ctx.userId)
      await dispatchNotification(tx, ctx.organizationId, [row.proposedBy!], {
        category: "hygiene",
        kind: "ecart_a_valider",
        title: `Action refusée : ${row.title}`.slice(0, 200),
        body: why.slice(0, 300),
        stillAt: row.establishmentId,
        href: `/haccp/actions-correctives?e=${row.establishmentId}`,
      });
  });
}

export async function listCorrectiveActions(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: {
    status?: "ouvertes" | "closes" | "toutes";
    limit?: number;
    offset?: number;
    /** Écarts à traiter, du plus ancien au plus récent. */
    oldest?: boolean;
    /** Dossier de contrôle : écarts détectés sur la période, et ceux d'avant encore à traiter quand elle commence. */
    period?: { from: string; to: string };
  } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const closer = sql<string | null>`(select display_name from users u where u.id = ${CA.closedBy})`;
  const author = sql<string | null>`(select display_name from users u where u.id = ${CA.createdBy})`;
  const proposer = sql<string | null>`(select display_name from users u where u.id = ${CA.proposedBy})`;
  return dbx
    .select({
      action: CA,
      establishmentName: schema.establishments.name,
      closedByName: closer,
      createdByName: author,
      proposedByName: proposer,
    })
    .from(CA)
    .innerJoin(schema.establishments, eq(schema.establishments.id, CA.establishmentId))
    .where(
      and(
        eq(CA.organizationId, ctx.organizationId),
        inArray(CA.establishmentId, establishmentIds),
        opts.status === "closes" ? isNotNull(CA.closedAt) : opts.status === "toutes" ? undefined : isNull(CA.closedAt),
        opts.period
          ? or(
              serviceDayBetween(CA.detectedAt, opts.period.from, opts.period.to),
              and(
                lt(CA.detectedAt, serviceDayStart(opts.period.from)),
                or(isNull(CA.closedAt), gte(CA.closedAt, serviceDayStart(opts.period.from))),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(
      // Actions proposées en tête (C16-304) : elles attendent la réponse du responsable, et l'alerte « à valider » ouvre cette liste.
      ...(opts.status === "ouvertes" ? [desc(isNotNull(CA.proposedAt))] : []),
      opts.status === "closes" ? desc(CA.closedAt) : opts.oldest ? asc(CA.detectedAt) : desc(CA.detectedAt),
      desc(CA.id),
    )
    .limit(opts.limit ?? 500)
    .offset(opts.offset ?? 0);
}

/** Nombre d'écarts à traiter et clos de l'établissement : la liste se lit page par page, le total reste exact. */
export async function correctiveCounts(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({
      ouvertes: sql<number>`(count(*) filter (where ${CA.closedAt} is null))::int`,
      closes: sql<number>`(count(*) filter (where ${CA.closedAt} is not null))::int`,
    })
    .from(CA)
    .where(and(eq(CA.organizationId, ctx.organizationId), eq(CA.establishmentId, establishmentId)));
  return { ouvertes: Number(r!.ouvertes), closes: Number(r!.closes) };
}

export async function openCorrectiveCount(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int`, oldest: sql<Date | null>`min(${CA.detectedAt})` })
    .from(CA)
    .where(
      and(eq(CA.organizationId, ctx.organizationId), eq(CA.establishmentId, establishmentId), isNull(CA.closedAt)),
    );
  return { open: Number(r!.n), oldest: r!.oldest ? new Date(r!.oldest) : null };
}

export type OpenGap = {
  establishmentId: string;
  source: string;
  title: string;
  detectedAt: Date;
  /** Un salarié a dit ce qu'il a fait : un responsable doit valider. */
  proposed: boolean;
};

/** Écarts et rappels de produits encore ouverts de plusieurs restaurants, en une lecture (accueil « À faire »). */
export async function openGaps(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<OpenGap[]> {
  assertPermission(ctx, "haccp.view");
  const allowed = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!allowed.length) return [];
  return dbx
    .select({
      establishmentId: CA.establishmentId,
      source: CA.source,
      title: CA.title,
      detectedAt: CA.detectedAt,
      proposed: sql<boolean>`${CA.proposedAt} is not null`,
    })
    .from(CA)
    .where(and(eq(CA.organizationId, ctx.organizationId), inArray(CA.establishmentId, allowed), isNull(CA.closedAt)))
    .orderBy(desc(CA.detectedAt), desc(CA.id));
}

/* ──────────────── Détection automatique (planificateur) ──────────────── */

/**
 * Ouvert ou fermé d'après les réglages HACCP (H-06, audit v0.429), sans lire le planning : true / false, ou null si rien
 * n'est réglé (le planning décide). Jours : 0 = lundi … 6 = dimanche, comme le planning ALTAIR.
 */
export { openFromSettings };
