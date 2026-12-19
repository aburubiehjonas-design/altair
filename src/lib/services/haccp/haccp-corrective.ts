/**
 * Registre des actions correctives HACCP (v0.136).
 * - Ouverture automatique (planificateur, sondes) : un écart = une ligne grâce à `dedup_key` (ON CONFLICT DO NOTHING).
 * - Clôture par l'équipe (haccp.record) avec l'action menée ; jamais supprimée ; tracée au journal d'audit.
 * - Le planning sert de calendrier d'ouverture : un jour sans personne au planning (alors que l'établissement en a un) est réputé fermé.
 * Rien ici n'est un seuil réglementaire : « à valider par un professionnel » (K-060).
 */
import { parisDayBetween } from "@/lib/db/paris-day";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { cleaningDue, SERVICE_SPLIT } from "@/lib/haccp/rules";
import { previousDay, sensorSilent, SENSOR_SILENT_MINUTES, type CorrectiveSource } from "@/lib/haccp/automation";
import { HaccpError } from "@/lib/haccp/errors";
import { openFromSettings } from "@/lib/haccp/opening";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const dayOf = (col: unknown) => sql`(${col} AT TIME ZONE 'Europe/Paris')::date`;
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
      detail: o.detail?.slice(0, 1000) ?? null,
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
  return dbx.transaction((tx) =>
    openCorrectiveActionTx(tx, {
      organizationId: ctx.organizationId,
      establishmentId: data.establishmentId,
      source: "manuel",
      dedupKey: null,
      title: data.title,
      detail: data.detail,
      createdBy: ctx.userId,
    }),
  );
}

export async function closeCorrectiveAction(ctx: AccessContext, id: string, actionTaken: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const action = actionTaken.trim();
  if (action.length < 3)
    throw new HaccpError(
      "Indiquez l'action menée (ex. produits jetés, technicien appelé, porte réparée, nettoyage refait).",
    );
  if (!isUuid(id)) throw new HaccpError("Action corrective introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select()
    .from(CA)
    .where(and(eq(CA.id, id), eq(CA.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Action corrective introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.closedAt) throw new HaccpError("Cette action corrective est déjà close.");
  await dbx.transaction(async (tx) => {
    const [after] = await tx
      .update(CA)
      .set({ actionTaken: action.slice(0, 1000), closedAt: new Date(), closedBy: ctx.userId })
      .where(and(eq(CA.id, id), isNull(CA.closedAt)))
      .returning();
    if (!after) throw new HaccpError("Cette action corrective est déjà close.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_corrective.close",
      entityType: "haccp_corrective_action",
      entityId: id,
      before: row,
      after,
    });
  });
}

export async function listCorrectiveActions(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { status?: "ouvertes" | "closes" | "toutes"; limit?: number; period?: { from: string; to: string } } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const closer = sql<string | null>`(select display_name from users u where u.id = ${CA.closedBy})`;
  const author = sql<string | null>`(select display_name from users u where u.id = ${CA.createdBy})`;
  return dbx
    .select({ action: CA, establishmentName: schema.establishments.name, closedByName: closer, createdByName: author })
    .from(CA)
    .innerJoin(schema.establishments, eq(schema.establishments.id, CA.establishmentId))
    .where(
      and(
        eq(CA.organizationId, ctx.organizationId),
        inArray(CA.establishmentId, establishmentIds),
        opts.status === "closes" ? isNotNull(CA.closedAt) : opts.status === "toutes" ? undefined : isNull(CA.closedAt),
        opts.period ? parisDayBetween(CA.detectedAt, opts.period.from, opts.period.to) : undefined,
      ),
    )
    .orderBy(opts.status === "closes" ? desc(CA.closedAt) : desc(CA.detectedAt))
    .limit(opts.limit ?? 500);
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

/* ──────────────── Détection automatique (planificateur) ──────────────── */

/**
 * Ouvert ou fermé d'après les réglages HACCP (H-06, audit v0.429), sans lire le planning : true / false, ou null si rien
 * n'est réglé (le planning décide). Jours : 0 = lundi … 6 = dimanche, comme le planning ALTAIR.
 */
export { openFromSettings };

/**
 * Jours « ouverts » d'après le planning : si l'établissement a au moins un créneau dans les 14 jours autour du jour,
 * le jour est ouvert seulement s'il porte un créneau. Sans aucun planning, tous les jours sont réputés ouverts.
 */
export async function openOnDay(dbx: DB, establishmentId: string, day: string): Promise<boolean> {
  // Jours d'ouverture réglés (H-06) : « On est ouvert » du jour d'abord, puis les fermetures exceptionnelles (HACCP-01)
  // et les jours de fermeture habituels ; sinon le planning.
  const HS = schema.haccpDaySettings;
  const [st] = await dbx
    .select({ closed: HS.closedWeekdays, openOn: HS.openOn, openDays: HS.openDays, closures: HS.closures })
    .from(HS)
    .where(eq(HS.establishmentId, establishmentId));
  const rule = openFromSettings(st ?? null, day);
  if (rule !== null) return rule;
  const sh = schema.shifts;
  const [r] = await dbx
    .select({
      around: sql<number>`count(*) filter (where ${sh.date} between (${day}::date - 7) and (${day}::date + 7))::int`,
      onDay: sql<number>`count(*) filter (where ${sh.date} = ${day}::date)::int`,
    })
    .from(sh)
    .where(eq(sh.establishmentId, establishmentId));
  return Number(r!.around) === 0 || Number(r!.onDay) > 0;
}

const EXPIRED_LOOKBACK_DAYS = 60;

export type AutomationReport = {
  opened: number;
  silent: number;
  missingReadings: number;
  missingCleaning: number;
  expired: number;
};

/**
 * Une passe de détection (toutes les organisations) : sondes muettes, relevés et nettoyages quotidiens non faits la veille,
 * lots à DLC dépassée encore ouverts. Idempotente : relancer la passe n'ouvre rien de plus.
 */
export async function runHaccpAutomation(now: Date = new Date(), dbx: DB = defaultDb): Promise<AutomationReport> {
  const today = parisDay(now),
    yesterday = previousDay(today);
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

  // 1. Sondes muettes (une action par sonde et par jour).
  const sensors = await dbx
    .select({ s: schema.temperatureSensors, eqName: schema.equipment.name })
    .from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .where(and(isNull(schema.temperatureSensors.archivedAt), isNull(schema.equipment.archivedAt)));
  for (const { s, eqName } of sensors) {
    if (!sensorSilent(s.lastSeenAt ? new Date(s.lastSeenAt) : null, new Date(s.createdAt), now)) continue;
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
    )
      rep.silent++;
  }

  // 2. Relevés de température de la veille : un écart par établissement et par jour.
  const E = schema.equipment,
    R = schema.temperatureReadings;
  const eqs = await dbx
    .select({
      id: E.id,
      org: E.organizationId,
      est: E.establishmentId,
      name: E.name,
      per: E.readingsPerDay,
      n: sql<number>`(select count(*)::int from ${R} r where r.equipment_id = ${E.id} and r.cancelled_at is null and (r.read_at at time zone 'Europe/Paris')::date = ${yesterday}::date)`,
    })
    .from(E)
    .where(and(isNull(E.archivedAt), eq(E.tempTracked, true), sql`${dayOf(E.createdAt)} < ${yesterday}::date`));
  const missingByEst = new Map<string, { org: string; items: string[] }>();
  for (const e of eqs) {
    if (Number(e.n) >= e.per) continue;
    const m = missingByEst.get(e.est) ?? { org: e.org, items: [] };
    m.items.push(`${e.name} (${Number(e.n)}/${e.per})`);
    missingByEst.set(e.est, m);
  }
  for (const [est, m] of missingByEst) {
    if (!(await openOnDay(dbx, est, yesterday))) continue;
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
  }

  // 3. Nettoyage quotidien (« chaque jour », « après chaque service ») non fait la veille.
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
      zone: Z.name,
      lastBefore: sql<
        string | null
      >`(select max((c.done_at at time zone 'Europe/Paris')::date)::text from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and (c.done_at at time zone 'Europe/Paris')::date < ${yesterday}::date)`,
      onDay: sql<number>`(select count(*)::int from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and (c.done_at at time zone 'Europe/Paris')::date = ${yesterday}::date)`,
      // HACCP-03 : passage du soir (à partir de 17 h) attendu si quelqu'un était au planning après 18 h ce jour-là.
      evening: sql<number>`(select count(*)::int from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and (c.done_at at time zone 'Europe/Paris')::date = ${yesterday}::date and to_char(c.done_at at time zone 'Europe/Paris', 'HH24:MI') >= ${SERVICE_SPLIT})`,
      eveningShift: sql<boolean>`exists (select 1 from ${schema.shifts} s where s.establishment_id = ${Z.establishmentId} and s.date = ${yesterday}::date and (s.end_time > '18:00' or s.end_time < s.start_time))`,
    })
    .from(T)
    .innerJoin(Z, eq(Z.id, T.zoneId))
    .where(
      and(
        isNull(T.archivedAt),
        isNull(Z.archivedAt),
        inArray(T.frequency, ["jour", "service"]),
        sql`${dayOf(T.createdAt)} < ${yesterday}::date`,
      ),
    );
  const cleanByEst = new Map<string, { org: string; items: string[] }>();
  for (const t of tasks) {
    const eveningMissing = t.freq === "service" && Number(t.onDay) > 0 && t.eveningShift && Number(t.evening) === 0;
    if (!eveningMissing && (Number(t.onDay) > 0 || !cleaningDue(t.freq, t.lastBefore, yesterday))) continue;
    const m = cleanByEst.get(t.est) ?? { org: t.org, items: [] };
    m.items.push(`${t.zone} › ${t.name}${eveningMissing ? " (soir)" : ""}`);
    cleanByEst.set(t.est, m);
  }
  for (const [est, m] of cleanByEst) {
    if (!(await openOnDay(dbx, est, yesterday))) continue;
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
  }

  // 4. Lots à DLC dépassée encore ouverts en stock (la DDM dépassée n'est pas un risque sanitaire : non signalée ici).
  //    Seulement les DLC des 60 derniers jours : les lots plus anciens oubliés restent visibles dans Stocks › Dates limites.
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
        eq(L.kind, "dlc"),
        lt(L.expiresOn, today),
        gte(
          L.expiresOn,
          new Date(Date.parse(`${today}T12:00:00Z`) - EXPIRED_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10),
        ),
      ),
    );
  for (const l of lots) {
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
  }
  return rep;
}
