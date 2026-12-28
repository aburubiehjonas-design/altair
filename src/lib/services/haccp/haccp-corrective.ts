/**
 * Registre des actions correctives HACCP (v0.136).
 * - Ouverture automatique (planificateur, sondes) : un écart = une ligne grâce à `dedup_key` (ON CONFLICT DO NOTHING).
 * - Clôture par l'équipe (haccp.record) avec l'action menée ; jamais supprimée ; tracée au journal d'audit.
 * - Le planning sert de calendrier d'ouverture : un jour sans personne au planning (alors que l'établissement en a un) est réputé fermé.
 * Rien ici n'est un seuil réglementaire : « à valider par un professionnel » (K-060).
 */
import {
  fermeturesPassees,
  reglagesPasses,
  relevesAttendus,
  rythmeQuotidien,
} from "@/lib/services/haccp/reglages-passes";
import { pluriel } from "@/lib/format/pluriel";
import { aLieu } from "@/lib/format/lieu";
import { serviceDayBetween, serviceDayStart } from "@/lib/db/service-day";
import { serviceDayIs, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { composeAction, correctiveTextProblem, isImmediateAction } from "@/lib/haccp/corrective-text";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { cleaningDue, SERVICE_SPLIT } from "@/lib/haccp/rules";
import { silentSensorIds } from "@/lib/services/haccp/sensor-watch";
import { previousDay, SENSOR_SILENT_MINUTES, type CorrectiveSource } from "@/lib/haccp/automation";
import { lateAlertNote } from "@/lib/haccp/offline-time";
import { HaccpError } from "@/lib/haccp/errors";
import { openFromSettings } from "@/lib/haccp/opening";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const CA = schema.haccpCorrectiveActions;

export type OpenInput = {
  organizationId: string;
  establishmentId: string;
  source: CorrectiveSource;
  sourceId?: string | null;
  dedupKey: string | null;
  title: string;
  detail?: string | null;
  detectedAt?: Date;
  createdBy?: string | null;
};

/** Ouvre une action corrective (idempotent par dedupKey). Renvoie son id, ou celui de l'action déjà ouverte pour ce même écart. */
export async function openCorrectiveActionTx(tx: Tx | DB, o: OpenInput): Promise<string> {
  const [row] = await tx
    .insert(CA)
    .values({
      organizationId: o.organizationId,
      establishmentId: o.establishmentId,
      source: o.source,
      sourceId: o.sourceId ?? null,
      dedupKey: o.dedupKey,
      title: o.title.slice(0, 200),
      detail: o.detail?.slice(0, 2000) ?? null,
      detectedAt: o.detectedAt ?? new Date(),
      createdBy: o.createdBy ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (row) {
    await writeAudit(tx, {
      organizationId: o.organizationId,
      userId: o.createdBy ?? null,
      action: "haccp_corrective.open",
      entityType: "haccp_corrective_action",
      entityId: row.id,
      after: row,
    });
    return row.id;
  }
  const [existing] = await tx
    .select({ id: CA.id })
    .from(CA)
    .where(and(eq(CA.organizationId, o.organizationId), eq(CA.dedupKey, o.dedupKey!)));
  return existing!.id;
}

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

/**
 * Jours « ouverts » d'après le planning, quand aucun jour n'est réglé : une semaine (lundi-dimanche) sans aucun créneau
 * est ouverte (planning pas encore fait) ; dans une semaine planifiée, un jour sans créneau n'est fermé que si rien n'y a
 * été fait : un relevé, un nettoyage, une liste, une réception, un pointage ou une vente le rouvre (C-01, audit 21/12).
 */
export async function openOnDay(dbx: DB, establishmentId: string, day: string): Promise<boolean> {
  return (await openDaysOf(dbx, [establishmentId], [day])).has(`${establishmentId}|${day}`);
}

const weekOf = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
};

/**
 * Même règle pour plusieurs jours ou plusieurs établissements : les couples ouverts, sous la forme « établissement|jour ».
 * Réglages et planning sont lus une seule fois ; un dossier de six mois posait plus de trois cents questions à la base.
 */
export async function openDaysOf(
  dbx: DB,
  establishmentIds: readonly string[],
  days: readonly string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!establishmentIds.length || !days.length) return out;
  // Jours d'ouverture réglés (H-06) : « On est ouvert » du jour d'abord, puis les fermetures exceptionnelles (HACCP-01)
  // et les jours de fermeture habituels ; sinon le planning.
  const HS = schema.haccpDaySettings;
  const settings = new Map(
    (
      await dbx
        .select({
          est: HS.establishmentId,
          org: HS.organizationId,
          closed: HS.closedWeekdays,
          openOn: HS.openOn,
          openDays: HS.openDays,
          closures: HS.closures,
        })
        .from(HS)
        .where(inArray(HS.establishmentId, [...establishmentIds]))
    ).map((x) => [x.est, x]),
  );
  const closedAt = await fermeturesPassees(
    dbx,
    [...new Set([...settings.values()].map((x) => x.org))],
    [...settings.keys()],
    [...days].sort()[0]!,
  );
  const unset: { est: string; day: string }[] = [];
  for (const est of establishmentIds)
    for (const day of days) {
      const st = settings.get(est);
      const rule = openFromSettings(st ? { ...st, closed: closedAt(est, day, st.closed) } : null, day);
      if (rule) out.add(`${est}|${day}`);
      else if (rule === null) unset.push({ est, day });
    }
  if (unset.length) await openByPlanning(dbx, unset, out);
  await sansLesConges(dbx, establishmentIds, days, settings, out);
  return out;
}

/** Aucun jour réglé : le planning, puis ce qui a été fait, disent si le restaurant a ouvert. */
async function openByPlanning(dbx: DB, unset: { est: string; day: string }[], out: Set<string>) {
  const weeks = unset.map((x) => weekOf(x.day)).sort();
  const sh = schema.shifts;
  // Semaines entières (lundi-dimanche) : l'index (établissement, date) ne lit que cette période.
  const planned = await dbx
    .selectDistinct({ est: sh.establishmentId, day: sql<string>`${sh.date}::text` })
    .from(sh)
    .where(
      and(
        inArray(sh.establishmentId, [...new Set(unset.map((x) => x.est))]),
        sql`${sh.date} between ${weeks[0]!}::date and ${weeks.at(-1)!}::date + 6`,
      ),
    );
  const onDay = new Set(planned.map((p) => `${p.est}|${p.day}`)),
    inWeek = new Set(planned.map((p) => `${p.est}|${weekOf(p.day)}`));
  for (const { est, day } of unset)
    if (!inWeek.has(`${est}|${weekOf(day)}`) || onDay.has(`${est}|${day}`) || (await activityOnDay(dbx, est, day)))
      out.add(`${est}|${day}`);
}

/** Une privatisation ferme les réservations un jour ou deux, cuisine ouverte ; à partir de trois jours de suite, ce sont des congés. */
const CONGES_JOURS = 3;

/**
 * Congés notés seulement dans Réservations (C16-273) : les relevés étaient réclamés chaque jour à un restaurant fermé, téléphone et
 * e-mail compris. Fermé si trois jours de suite ou plus y sont notés fermés, sans créneau au planning, sans rien de fait ce jour-là,
 * et si personne n'a touché « On est ouvert ». Retire ces jours de `out`.
 */
async function sansLesConges(
  dbx: DB,
  establishmentIds: readonly string[],
  days: readonly string[],
  settings: ReadonlyMap<string, { openOn: string | null; openDays: string[] | null }>,
  out: Set<string>,
) {
  if (!out.size) return;
  const X = schema.reservationExceptions,
    sh = schema.shifts;
  const sorted = [...days].sort();
  const [from, to] = [addDaysIso(sorted[0]!, 1 - CONGES_JOURS), addDaysIso(sorted.at(-1)!, CONGES_JOURS - 1)];
  const noted = new Set(
    (
      await dbx
        .select({ est: X.establishmentId, day: X.day })
        .from(X)
        .where(
          and(
            inArray(X.establishmentId, [...establishmentIds]),
            eq(X.closed, true),
            isNull(X.serviceId),
            gte(X.day, from),
            lte(X.day, to),
          ),
        )
    ).map((x) => `${x.est}|${x.day}`),
  );
  if (!noted.size) return;
  const inLeave = (est: string, day: string) => {
    if (!noted.has(`${est}|${day}`)) return false;
    let run = 1;
    for (const step of [-1, 1])
      for (let d = addDaysIso(day, step); run < CONGES_JOURS && noted.has(`${est}|${d}`); d = addDaysIso(d, step))
        run++;
    return run >= CONGES_JOURS;
  };
  const maybe = establishmentIds.flatMap((est) =>
    days
      .filter((day) => {
        const st = settings.get(est);
        const saidOpen = st?.openOn === day || !!st?.openDays?.includes(day);
        return out.has(`${est}|${day}`) && !saidOpen && inLeave(est, day);
      })
      .map((day) => ({ est, day })),
  );
  if (!maybe.length) return;
  const planned = new Set(
    (
      await dbx
        .selectDistinct({ est: sh.establishmentId, day: sql<string>`${sh.date}::text` })
        .from(sh)
        .where(
          and(
            inArray(sh.establishmentId, [...establishmentIds]),
            inArray(
              sh.date,
              maybe.map((m) => m.day),
            ),
          ),
        )
    ).map((x) => `${x.est}|${x.day}`),
  );
  for (const { est, day } of maybe)
    if (!planned.has(`${est}|${day}`) && !(await activityOnDay(dbx, est, day))) out.delete(`${est}|${day}`);
}

/** Quelque chose a été fait ce jour-là dans l'établissement (enregistrement HACCP, pointage ou vente). */
async function activityOnDay(dbx: DB, establishmentId: string, day: string): Promise<boolean> {
  const R = schema.temperatureReadings,
    C = schema.cleaningRecords,
    K = schema.checklistRuns,
    RC = schema.receptionControls,
    CE = schema.clockEvents,
    S = schema.salesEntries;
  const res = await dbx.execute<{ any: boolean }>(sql`select (
      exists (select 1 from ${R} where ${R.establishmentId} = ${establishmentId} and ${R.cancelledAt} is null and ${serviceDayIs(R.readAt, day)})
      or exists (select 1 from ${C} where ${C.establishmentId} = ${establishmentId} and ${C.cancelledAt} is null and ${serviceDayIs(C.doneAt, day)})
      or exists (select 1 from ${K} where ${K.establishmentId} = ${establishmentId} and ${K.cancelledAt} is null and ${serviceDayIs(K.doneAt, day)})
      or exists (select 1 from ${RC} where ${RC.establishmentId} = ${establishmentId} and ${RC.cancelledAt} is null and ${serviceDayIs(RC.receivedAt, day)})
      or exists (select 1 from ${CE} where ${CE.establishmentId} = ${establishmentId} and ${CE.day} = ${day}::date)
      or exists (select 1 from ${S} where ${S.establishmentId} = ${establishmentId} and ${S.businessDate} = ${day}::date)
    ) as any`);
  return !!res.rows[0]?.any;
}

const EXPIRED_LOOKBACK_DAYS = 60;

export type AutomationReport = {
  opened: number;
  silent: number;
  missingReadings: number;
  missingCleaning: number;
  expired: number;
};

interface PasseHaccp {
  now: Date;
  today: string;
  /** Journée de service (C01-001) : avant 4 h, l'équipe du soir ferme encore ; la veille n'est jugée qu'à partir de 4 h. */
  yesterday: string;
  dbx: DB;
  suite: ReturnType<typeof chacun>;
  rep: AutomationReport;
  /** Ouvre l'écart s'il ne l'a jamais été ; dit s'il est nouveau. */
  open: (o: OpenInput) => Promise<boolean>;
}

/** Sondes muettes (un écart ouvert à la fois par sonde ; clos sans réparation, un autre le lendemain). */
async function sondesMuettes({ now, today, dbx, suite, rep, open }: PasseHaccp) {
  const sensors = await dbx
    .select({ s: schema.temperatureSensors, eqName: schema.equipment.name, estName: schema.establishments.name })
    .from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.temperatureSensors.establishmentId))
    .where(
      and(
        isNull(schema.temperatureSensors.archivedAt),
        isNull(schema.equipment.archivedAt),
        organisationOuverte(schema.temperatureSensors.organizationId),
        // Frigo dont le suivi est coupé : ses mesures sont refusées, sa sonde n'est pas en panne (C01-224).
        eq(schema.equipment.tempTracked, true),
      ),
    );
  const silentIds = await silentSensorIds(
    dbx,
    sensors.map((x) => x.s),
    now,
  );
  const silentByEst = new Map<string, { org: string; estName: string; items: string[] }>();
  for (const { s, eqName, estName } of sensors) {
    await suite.essayer(
      `sonde ${s.id}`,
      async () => {
        if (!silentIds.has(s.id)) return;
        // C01-173 : une sonde en panne une semaine ouvrait sept écarts à clore. Le premier suffit tant qu'il est ouvert, et
        // que la sonde n'a rien renvoyé depuis (C16-276) : revenue puis de nouveau muette, c'est une autre coupure, à dire.
        const [waiting] = await dbx
          .select({ id: CA.id })
          .from(CA)
          .where(
            and(
              eq(CA.organizationId, s.organizationId),
              eq(CA.source, "sonde_muette"),
              eq(CA.sourceId, s.id),
              isNull(CA.closedAt),
              s.lastSeenAt ? gte(CA.detectedAt, s.lastSeenAt) : undefined,
            ),
          )
          .limit(1);
        if (waiting) return;
        if (
          await open({
            organizationId: s.organizationId,
            establishmentId: s.establishmentId,
            source: "sonde_muette",
            sourceId: s.id,
            dedupKey: `sonde_muette:${s.id}:${today}`,
            title: `Sonde « ${s.name} » (${eqName}) muette`,
            detail: `Aucune mesure reçue depuis plus de ${SENSOR_SILENT_MINUTES / 60} h${s.lastSeenAt ? ` (dernière : ${new Date(s.lastSeenAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })})` : " (jamais reçue)"}. Vérifier la pile, le réseau ou la passerelle ; faire les relevés à la main en attendant.`,
            detectedAt: now,
          })
        ) {
          rep.silent++;
          const m = silentByEst.get(s.establishmentId) ?? { org: s.organizationId, estName, items: [] };
          m.items.push(eqName);
          silentByEst.set(s.establishmentId, m);
        }
      },
      s.establishmentId,
    );
  }
  // C16-107 : une sonde qui se tait ne prévenait personne avant la relance des 2 h, alors qu'une coupure de courant arrête
  // la sonde et le frigo. Un message par restaurant : une passerelle en panne fait taire toutes ses sondes à la fois.
  for (const [est, m] of silentByEst)
    await suite.essayer(`établissement ${est}`, () =>
      dbx.transaction(async (tx) => {
        await dispatchNotification(tx, m.org, await membersWith(tx, m.org, "haccp.manage", est), {
          category: "hygiene",
          kind: "sonde_muette",
          title:
            m.items.length === 1
              ? `${m.items[0]} : la sonde n'envoie plus de mesure ${aLieu(m.estName)}`.slice(0, 200)
              : `${m.items.length} sondes n'envoient plus de mesure ${aLieu(m.estName)}`,
          body: `${m.items.length > 1 ? `${m.items.join(", ")}. ` : ""}Rien reçu depuis plus de ${SENSOR_SILENT_MINUTES / 60} h : vérifier que le frigo est alimenté, puis la pile et le réseau. Faire les relevés à la main en attendant.`,
          href: `/haccp/actions-correctives?e=${est}`,
        });
      }),
    );
}

/** Relevés de température de la veille : un écart par établissement et par jour. */
async function relevesManquants({ now, yesterday, dbx, suite, rep, open }: PasseHaccp) {
  const E = schema.equipment,
    R = schema.temperatureReadings;
  const eqs = await dbx
    .select({
      id: E.id,
      org: E.organizationId,
      est: E.establishmentId,
      name: E.name,
      per: E.readingsPerDay,
      // « equipment"."id » écrit en entier (C01-058) : sur une seule table, Drizzle écrit « id » tout court, que la
      // sous-requête prenait pour celui du relevé. Le compte valait toujours 0 et l'écart s'ouvrait chaque jour.
      n: sql<number>`(select count(*)::int from ${R} r where r.equipment_id = "equipment"."id" and r.cancelled_at is null and ${serviceDayIs(sql`r.read_at`, yesterday)} and ${countsAsRound("r")})`,
    })
    .from(E)
    .where(
      and(
        isNull(E.archivedAt),
        eq(E.tempTracked, true),
        organisationOuverte(E.organizationId),
        sql`${serviceDayOf(E.createdAt)} < ${yesterday}::date`,
      ),
    );
  // C01-201 : un frigo passé à 2 relevés, ou réactivé, le matin même n'était pas en défaut la veille.
  const manque = eqs.filter((e) => Number(e.n) < e.per);
  const eqAt = await reglagesPasses(
    dbx,
    [...new Set(manque.map((e) => e.org))],
    "equipment",
    manque.map((e) => e.id),
    yesterday,
  );
  const missingByEst = new Map<string, { org: string; items: string[] }>();
  for (const e of manque) {
    const per = relevesAttendus(
      eqAt(e.id, yesterday, { archivedAt: null, readingsPerDay: e.per, tempTracked: true }),
      yesterday,
    );
    if (Number(e.n) >= per) continue;
    const m = missingByEst.get(e.est) ?? { org: e.org, items: [] };
    m.items.push(`${e.name} (${Number(e.n)}/${per})`);
    missingByEst.set(e.est, m);
  }
  for (const [est, m] of missingByEst) {
    await suite.essayer(`établissement ${est}`, async () => {
      if (!(await openOnDay(dbx, est, yesterday))) return;
      if (
        await open({
          organizationId: m.org,
          establishmentId: est,
          source: "releves_manquants",
          dedupKey: `releves_manquants:${est}:${yesterday}`,
          title: `Relevés de température incomplets le ${yesterday.split("-").reverse().join("/")}`,
          detail: `${m.items.join(", ")}. Un relevé oublié ne se saisit pas après coup : noter la cause et la mesure prise (rappel, sonde, organisation).`,
          detectedAt: now,
        })
      )
        rep.missingReadings++;
    });
  }
}

/** Nettoyage quotidien (« chaque jour », « après chaque service ») non fait la veille. */
async function nettoyagesManquants({ now, yesterday, dbx, suite, rep, open }: PasseHaccp) {
  const T = schema.cleaningTasks,
    Z = schema.cleaningZones,
    C = schema.cleaningRecords;
  const tasks = await dbx
    .select({
      id: T.id,
      org: T.organizationId,
      name: T.name,
      freq: T.frequency,
      est: Z.establishmentId,
      zoneId: Z.id,
      zone: Z.name,
      lastBefore: sql<
        string | null
      >`(select max(${serviceDayOf(sql`c.done_at`)})::text from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and ${serviceDayOf(sql`c.done_at`)} < ${yesterday}::date)`,
      onDay: sql<number>`(select count(*)::int from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and ${serviceDayIs(sql`c.done_at`, yesterday)})`,
      // HACCP-03 : passage du soir (à partir de 17 h) attendu si quelqu'un était au planning après 18 h ce jour-là.
      evening: sql<number>`(select count(*)::int from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and ${serviceDayIs(sql`c.done_at`, yesterday)} and ${serviceTimeOf(sql`c.done_at`)} >= ${SERVICE_SPLIT})`,
      eveningShift: sql<boolean>`exists (select 1 from ${schema.shifts} s where s.establishment_id = ${Z.establishmentId} and s.date = ${yesterday}::date and (s.end_time > '18:00' or s.end_time < s.start_time))`,
    })
    .from(T)
    .innerJoin(Z, eq(Z.id, T.zoneId))
    .where(
      and(
        isNull(T.archivedAt),
        isNull(Z.archivedAt),
        organisationOuverte(T.organizationId),
        inArray(T.frequency, ["jour", "service"]),
        sql`${serviceDayOf(T.createdAt)} < ${yesterday}::date`,
      ),
    );
  const cleanByEst = new Map<string, { org: string; items: string[] }>();
  const aJuger = tasks.filter((t) => t.freq === "service" || Number(t.onDay) === 0);
  const cleanOrgs = [...new Set(aJuger.map((t) => t.org))];
  const [taskAt, zoneAt] = await Promise.all([
    reglagesPasses(
      dbx,
      cleanOrgs,
      "cleaning_task",
      aJuger.map((t) => t.id),
      yesterday,
    ),
    reglagesPasses(dbx, cleanOrgs, "cleaning_zone", [...new Set(aJuger.map((t) => t.zoneId))], yesterday),
  ]);
  for (const t of aJuger) {
    const rythme = rythmeQuotidien(
      taskAt(t.id, yesterday, { archivedAt: null, frequency: t.freq }),
      zoneAt(t.zoneId, yesterday, { archivedAt: null }),
      yesterday,
    );
    if (!rythme) continue;
    const eveningMissing = rythme === "service" && Number(t.onDay) > 0 && t.eveningShift && Number(t.evening) === 0;
    if (!eveningMissing && (Number(t.onDay) > 0 || !cleaningDue(t.freq, t.lastBefore, yesterday))) continue;
    const m = cleanByEst.get(t.est) ?? { org: t.org, items: [] };
    m.items.push(`${t.zone} › ${t.name}${eveningMissing ? " (soir)" : ""}`);
    cleanByEst.set(t.est, m);
  }
  for (const [est, m] of cleanByEst) {
    await suite.essayer(`établissement ${est}`, async () => {
      if (!(await openOnDay(dbx, est, yesterday))) return;
      if (
        await open({
          organizationId: m.org,
          establishmentId: est,
          source: "nettoyage_manquant",
          dedupKey: `nettoyage_manquant:${est}:${yesterday}`,
          title: `Nettoyage non enregistré le ${yesterday.split("-").reverse().join("/")}`,
          detail: `${m.items.join(", ")}. Refaire le poste aujourd'hui et noter la cause.`,
          detectedAt: now,
        })
      )
        rep.missingCleaning++;
    });
  }
}

/**
 * Lots à DLC dépassée encore ouverts en stock (la DDM dépassée n'est pas un risque sanitaire : non signalée ici).
 * Seulement les DLC des 60 derniers jours : les lots plus anciens oubliés restent visibles dans Stocks › Dates limites.
 */
async function lotsPerimes({ now, today, dbx, suite, rep, open }: PasseHaccp) {
  const L = schema.stockExpiryLots;
  const lots = await dbx
    .select({
      id: L.id,
      org: L.organizationId,
      est: L.establishmentId,
      exp: L.expiresOn,
      lot: L.lotNumber,
      item: schema.purchaseItems.name,
    })
    .from(L)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, L.itemId))
    .where(
      and(
        isNull(L.closedAt),
        organisationOuverte(L.organizationId),
        eq(L.kind, "dlc"),
        lt(L.expiresOn, today),
        gte(
          L.expiresOn,
          new Date(Date.parse(`${today}T12:00:00Z`) - EXPIRED_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10),
        ),
      ),
    );
  for (const l of lots) {
    await suite.essayer(
      `lot ${l.id}`,
      async () => {
        if (
          await open({
            organizationId: l.org,
            establishmentId: l.est,
            source: "date_limite",
            sourceId: l.id,
            dedupKey: `date_limite:${l.id}`,
            title: `${l.item}${l.lot ? ` (lot ${l.lot})` : ""} : DLC du ${l.exp.split("-").reverse().join("/")} dépassée`,
            detail:
              "Retirer et jeter le produit s'il est encore en stock (déclarer la perte « péremption »), puis clore le lot dans Inventaire › Dates limites. S'il est déjà écoulé, clore le lot « écoulé ».",
            detectedAt: now,
          })
        )
          rep.expired++;
      },
      l.est,
    );
  }
}

/**
 * Une passe de détection (toutes les organisations) : sondes muettes, relevés et nettoyages quotidiens non faits la veille,
 * lots à DLC dépassée encore ouverts. Idempotente : relancer la passe n'ouvre rien de plus.
 * Accès arrêté ou société suspendue : personne ne peut rien noter, aucun écart n'est ouvert à sa charge (C16-166).
 */
export async function runHaccpAutomation(now: Date = new Date(), dbx: DB = defaultDb): Promise<AutomationReport> {
  const suite = chacun("HACCP");
  const rep: AutomationReport = { opened: 0, silent: 0, missingReadings: 0, missingCleaning: 0, expired: 0 };
  const open = async (o: OpenInput) => {
    const before = await dbx
      .select({ id: CA.id })
      .from(CA)
      .where(and(eq(CA.organizationId, o.organizationId), eq(CA.dedupKey, o.dedupKey!)));
    if (before.length) return false;
    await dbx.transaction((tx) => openCorrectiveActionTx(tx, o));
    rep.opened++;
    return true;
  };
  const passe: PasseHaccp = {
    now,
    today: parisDay(now),
    yesterday: previousDay(serviceDay(now)),
    dbx,
    suite,
    rep,
    open,
  };
  await sondesMuettes(passe);
  await relevesManquants(passe);
  await nettoyagesManquants(passe);
  await lotsPerimes(passe);
  suite.conclure();
  return rep;
}

/* ──────────────── Relances des écarts ouverts (HX-11, audit v0.610) ──────────────── */

/** Paliers de relance : responsables HACCP à 2 h, puis direction aussi à 24 h et 72 h. Une seule fois par palier et par écart. */
export const REMINDER_STEPS = [
  { key: "2h", hours: 2, direction: false },
  { key: "24h", hours: 24, direction: true },
  { key: "72h", hours: 72, direction: true },
] as const;
const REMINDER_LOOKBACK_DAYS = 30;
/**
 * Rien ne presse tant que le restaurant est fermé (C16-274) : l'oubli de la veille du départ relançait la direction le lendemain puis
 * trois jours plus tard, en pleins congés. Ces relances partent le jour de la réouverture ; sondes, rappels et TIAC n'attendent pas.
 */
const ATTEND_LA_REOUVERTURE: ReadonlySet<string> = new Set<CorrectiveSource>([
  "releves_manquants",
  "nettoyage_manquant",
  "date_limite",
]);
/** Établissements lus à la fois. */
const REMINDER_BATCH = 100;

export function reminderStep(detectedAt: Date, now: Date) {
  const h = (now.getTime() - detectedAt.getTime()) / 3_600_000;
  return [...REMINDER_STEPS].reverse().find((s) => h >= s.hours) ?? null;
}

/**
 * Passe du planificateur : chaque écart encore ouvert est rappelé à 2 h, 24 h et 72 h (à valider compris). Un message par
 * établissement et par passe ; la table haccp_late_alerts (clé « ca:<id>:<palier> ») garantit un seul envoi par palier.
 */
export async function runCorrectiveReminders(
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ sent: number; establishments: number }> {
  const A = schema.haccpLateAlerts;
  const since = new Date(now.getTime() - REMINDER_LOOKBACK_DAYS * 86_400_000);
  const aRappeler = and(
    isNull(CA.closedAt),
    // Société suspendue (C16-126) : la relance partira à sa réouverture au lieu d'être notée sans être partie.
    organisationOuverte(CA.organizationId),
    gte(CA.detectedAt, since),
    lt(CA.detectedAt, new Date(now.getTime() - REMINDER_STEPS[0].hours * 3_600_000)),
    // La sonde transmet de nouveau (C16-277) : l'écart reste à clore, mais « n'envoie plus de mesure » ne se relance pas.
    sql`not (${CA.source} = 'sonde_muette' and exists (select 1 from ${schema.temperatureSensors} s
      where s.id = ${CA.sourceId} and s.last_seen_at > ${CA.detectedAt}))`,
  );
  // Lus par lots d'établissements (C12-111) : un plafond commun de 5 000 écarts, les plus anciens d'abord, laissait les écarts
  // récents de tout le monde sans relance dès que quelques restaurants n'en fermaient plus.
  const concernes = (await dbx.selectDistinct({ id: CA.establishmentId }).from(CA).where(aRappeler)).map((x) => x.id);
  const suite = chacun("écarts HACCP ouverts");
  let sent = 0,
    touched = 0;
  for (let i = 0; i < concernes.length; i += REMINDER_BATCH) {
    const lot = concernes.slice(i, i + REMINDER_BATCH);
    const open = await dbx
      .select({
        id: CA.id,
        org: CA.organizationId,
        est: CA.establishmentId,
        source: CA.source,
        title: CA.title,
        detectedAt: CA.detectedAt,
        proposed: CA.proposedAt,
        estName: schema.establishments.name,
      })
      .from(CA)
      .innerJoin(schema.establishments, eq(schema.establishments.id, CA.establishmentId))
      .where(and(aRappeler, inArray(CA.establishmentId, lot)))
      .orderBy(CA.detectedAt);
    const byEst = new Map<string, typeof open>();
    for (const r of open) {
      const list = byEst.get(r.est);
      if (list) list.push(r);
      else byEst.set(r.est, [r]);
    }
    const enAttente = [...new Set(open.filter((r) => ATTEND_LA_REOUVERTURE.has(r.source)).map((r) => r.est))];
    const ouverts = await openDaysOf(dbx, enAttente, [serviceDay(now)]);
    for (const [est, rows] of byEst) {
      await suite.essayer(`établissement ${est}`, async () => {
        const ouvert = ouverts.has(`${est}|${serviceDay(now)}`);
        const due = rows.map((r) => ({ r, step: reminderStep(new Date(r.detectedAt), now)! })).filter((x) => x.step);
        const aDire = due.filter(({ r }) => ouvert || !ATTEND_LA_REOUVERTURE.has(r.source));
        if (!aDire.length) return;
        let told = 0;
        // Marque et message ensemble (C12-027), et rien si personne ne le reçoit (C16-207) : la relance repart à la passe suivante.
        const reached = await ifSomeoneTold(dbx, async (tx) => {
          // Par paquets (règle 23) : au-delà de 13 000 écarts, une seule écriture dépassait la limite de la base (C12-116).
          const keys = new Set<string>();
          for (let k = 0; k < aDire.length; k += 500) {
            const inserted = await tx
              .insert(A)
              .values(
                aDire.slice(k, k + 500).map(({ r, step }) => ({
                  organizationId: r.org,
                  establishmentId: est,
                  day: parisDay(new Date(r.detectedAt)),
                  taskKey: `ca:${r.id}:${step.key}`,
                  title: r.title.slice(0, 200),
                })),
              )
              .onConflictDoNothing()
              .returning({ k: A.taskKey });
            for (const x of inserted) keys.add(x.k);
          }
          const fresh = due.filter(({ r, step }) => keys.has(`ca:${r.id}:${step.key}`));
          if (!fresh.length) return false;
          const org = fresh[0]!.r.org,
            name = fresh[0]!.r.estName;
          const managers = await membersWith(tx, org, "haccp.manage", est);
          const direction = fresh.some((x) => x.step.direction)
            ? await membersWith(tx, org, "members.manage", est)
            : [];
          const who = [...new Set([...managers, ...direction])];
          // Le message dit tout ce qui reste ouvert, la nouveauté d'abord, et remplace le précédent chez les mêmes personnes.
          const all = [...fresh, ...due.filter(({ r, step }) => !keys.has(`ca:${r.id}:${step.key}`))];
          const age = `depuis plus de ${Math.max(...all.map((x) => x.step.hours))} h`;
          // Les plus anciens d'abord (C16-304) : ce sont eux que la relance nomme, et ils étaient en dernière page.
          const href = `/haccp/actions-correctives?e=${est}&tri=anciens`;
          await settleNotifications(tx, org, { kinds: ["ecart_en_retard"], href, userIds: who });
          const r = await dispatchNotification(tx, org, who, {
            category: "hygiene",
            kind: "ecart_en_retard",
            title:
              all.length === 1
                ? `Écart ouvert ${age} ${aLieu(name)} : ${all[0]!.r.title}`.slice(0, 200)
                : `${pluriel(all.length, "écart HACCP ouvert", "écarts HACCP ouverts")} ${aLieu(name)}, le plus ancien ${age}`,
            // Au-delà de quatre, le compte suffit : la liste complète est sur la page.
            body: [
              ...all
                .slice(0, 4)
                .map(({ r }) => `${r.title}${r.proposed ? " (action proposée, à valider)" : ""}`.slice(0, 100)),
              ...(all.length > 4 ? [`et ${pluriel(all.length - 4, "autre")}`] : []),
            ].join(" · "),
            href,
          });
          mustReach(r);
          told = fresh.length;
          return true;
        });
        if (!reached) return;
        touched++;
        sent += told;
      });
    }
  }
  suite.conclure();
  return { sent, establishments: touched };
}
