/**
 * Sondes de température connectées (v0.136).
 * - Une sonde est rattachée à un équipement suivi ; elle transmet ses mesures à POST /api/haccp/sondes avec son jeton.
 * - Chaque mesure conservée devient un relevé HACCP (horodaté, jamais modifié) signé « Sonde … » au lieu d'une personne.
 * - Hors plage : relevé non conforme ET action corrective ouverte au registre (une par épisode, close par l'équipe).
 * - Aucun fabricant intégré ni vérifié : point d'entrée générique (INTEGRATION_REGISTRY.md). Une mesure de démonstration
 *   n'est possible que dans une organisation de démonstration (is_demo).
 */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, like, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { isConform, formatRange, formatTemperature } from "@/lib/haccp/rules";
import {
  hashSensorToken,
  keepSensorReading,
  newSensorToken,
  parseSensorTemperature,
  sensorMeasuredAt,
} from "@/lib/haccp/automation";
import { aMoment, jourParis } from "@/lib/format/date-heure";
import { dureeMinutes } from "@/lib/haccp/service-time";
import { HaccpError } from "@/lib/haccp/errors";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closeForRetiredSensorsTx } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { pushToHaccpTablets } from "@/lib/services/core/notification-envois";
import { silentSensorIds } from "@/lib/services/haccp/sensor-watch";
import { DomainError } from "@/lib/errors";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const INTERVALLE = "Intervalle : nombre entier de minutes, de 1 à 240";
export const sensorSchema = z.object({
  equipmentId: z.string().uuid("Équipement obligatoire"),
  name: z.string().trim().min(1, "Nom de la sonde obligatoire").max(80),
  // Un texte ou « 15,5 » répondait en anglais (C01-288).
  keepEveryMinutes: z.coerce.number(INTERVALLE).int(INTERVALLE).min(1, INTERVALLE).max(240, INTERVALLE).default(15),
});

async function loadSensor(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Sonde introuvable.", { code: "introuvable" });
  const [s] = await dbx
    .select()
    .from(schema.temperatureSensors)
    .where(and(eq(schema.temperatureSensors.id, id), eq(schema.temperatureSensors.organizationId, ctx.organizationId)));
  if (!s) throw new HaccpError("Sonde introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, s.establishmentId, dbx);
  return s;
}

/** Société de démonstration (base de test) : les sondes simulées y sont proposées. */
export async function sensorsDemoMode(ctx: AccessContext, dbx: DB = defaultDb): Promise<boolean> {
  assertPermission(ctx, "haccp.view");
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return !!o?.isDemo;
}

export async function listSensors(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = schema.temperatureSensors;
  const rows = await dbx
    .select({
      sensor: s,
      equipmentName: schema.equipment.name,
      tempMin: schema.equipment.tempMin,
      tempMax: schema.equipment.tempMax,
      refused: sql<boolean>`(${schema.equipment.archivedAt} is not null or not ${schema.equipment.tempTracked})`,
    })
    .from(s)
    .innerJoin(schema.equipment, eq(schema.equipment.id, s.equipmentId))
    .where(and(eq(s.organizationId, ctx.organizationId), eq(s.establishmentId, establishmentId)))
    .orderBy(asc(s.archivedAt), asc(schema.equipment.position), asc(s.name));
  const watched = rows.filter((r) => !r.sensor.archivedAt && !r.refused).map((r) => r.sensor);
  const silent = await silentSensorIds(dbx, watched, now);
  return rows.map((r) => {
    const { tokenHash: _h, ...sensor } = r.sensor;
    return {
      sensor,
      equipmentName: r.equipmentName,
      range: formatRange(r.tempMin, r.tempMax),
      /** Frigo archivé ou suivi coupé : ses mesures sont refusées. */
      refused: r.refused,
      silent: silent.has(sensor.id),
      lastConform: sensor.lastTemperature === null ? null : isConform(sensor.lastTemperature, r.tempMin, r.tempMax),
    };
  });
}

/** Crée une sonde : le jeton n'est rendu qu'ici, une seule fois. */
export async function createSensor(ctx: AccessContext, input: z.input<typeof sensorSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const data = sensorSchema.parse(input);
  const [e] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, data.equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new HaccpError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const refus = "Choisissez un équipement suivi en température (non archivé).";
  if (e.archivedAt || !e.tempTracked) throw new HaccpError(refus);
  const t = newSensorToken();
  return dbx.transaction(async (tx) => {
    // Archivé par un collègue entre-temps : pas de sonde sur un appareil retiré (C12-389).
    const [tenu] = await tx
      .select({ archivedAt: schema.equipment.archivedAt, tempTracked: schema.equipment.tempTracked })
      .from(schema.equipment)
      .where(eq(schema.equipment.id, e.id))
      .for("share");
    if (!tenu?.tempTracked || tenu.archivedAt) throw new HaccpError(refus);
    const [row] = await tx
      .insert(schema.temperatureSensors)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.establishmentId,
        equipmentId: e.id,
        name: data.name,
        tokenHash: t.hash,
        tokenHint: t.hint,
        keepEveryMinutes: data.keepEveryMinutes,
        createdBy: ctx.userId,
      })
      .returning();
    const { tokenHash: _h, ...safe } = row!;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "temperature_sensor.create",
      entityType: "temperature_sensor",
      entityId: row!.id,
      after: safe,
    });
    return { sensor: safe, token: t.token };
  });
}

/** Nouveau jeton (l'ancien cesse aussitôt de fonctionner). */
export async function rotateSensorToken(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const s = await loadSensor(ctx, id, dbx);
  if (s.archivedAt) throw new HaccpError("Sonde archivée.");
  const t = newSensorToken();
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.temperatureSensors)
      .set({ tokenHash: t.hash, tokenHint: t.hint })
      .where(eq(schema.temperatureSensors.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "temperature_sensor.rotate_token",
      entityType: "temperature_sensor",
      entityId: id,
      after: { tokenHint: t.hint },
    });
  });
  return t.token;
}

export async function setSensorArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const s = await loadSensor(ctx, id, dbx);
  if (!!s.archivedAt === archived) return;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.temperatureSensors)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.temperatureSensors.id, id));
    if (archived) await closeForRetiredSensorsTx(tx, ctx, [id], "Sonde retirée");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "temperature_sensor.archive" : "temperature_sensor.restore",
      entityType: "temperature_sensor",
      entityId: id,
      before: { archivedAt: s.archivedAt },
    });
  });
}

/** Délai après lequel une nouvelle sortie de plage est un autre épisode, même si l'écart précédent est resté ouvert. */
export const NEW_EPISODE_MS = 12 * 3_600_000;

export class SensorAuthError extends DomainError {}

export type IngestResult = {
  stored: boolean;
  conform: boolean;
  readingId: string | null;
  correctiveActionId: string | null;
};

/** Au-delà, une mesure est « reçue en retard » : la passerelle renvoie ce qu'elle a gardé pendant une coupure. */
const LATE_MS = 15 * 60_000;

/** Une heure hors plage sans que personne n'ait ouvert l'alerte : elle est redonnée. */
const STILL_OUT_MS = 3_600_000;

/** Ce que l'équipe a appris en dernier sur cet écart : « toujours hors plage » ou « revenu », et combien de retours ont été dits. */
async function dejaDit(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], establishmentId: string, caId: string) {
  const A = schema.haccpLateAlerts;
  const rows = await tx
    .select({ key: A.taskKey })
    .from(A)
    .where(
      and(
        eq(A.establishmentId, establishmentId),
        or(like(A.taskKey, `ca:${caId}:toujours%`), like(A.taskKey, `ca:${caId}:revenu%`)),
      ),
    )
    .orderBy(asc(A.sentAt));
  const retour = (k: string | undefined) => !!k?.includes(":revenu");
  return { revenu: retour(rows.at(-1)?.key), retours: rows.filter((x) => retour(x.key)).length };
}

/**
 * Frigo toujours hors plage (audit 360°, chantier 16, tour 37, C16-106) : une seule alerte partait par épisode, et la
 * relance des 2 h n'est pas urgente (gardée jusqu'à 7 h la nuit). Une alerte manquée à minuit, et la chambre froide était
 * perdue au matin. Une seconde alerte, une seule fois par écart, et seulement si aucun responsable n'a ouvert la première
 * ni proposé d'action. Une mesure ancienne renvoyée par la passerelle, ou un simple dégivrage, ne la déclenche pas.
 * Rechute (C16-363) : après « revenu à 3 °C », l'équipe croit le froid revenu. Ressorti depuis une heure, il est dit de nouveau
 * hors plage, même si la première alerte avait été lue ou une action proposée.
 */
async function warnStillOutTx(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  s: typeof schema.temperatureSensors.$inferSelect,
  q: typeof schema.equipment.$inferSelect,
  o: { caId: string; detectedAt: Date; at: Date; now: Date; t: string },
) {
  if (o.now.getTime() - o.at.getTime() > LATE_MS || o.at.getTime() - o.detectedAt.getTime() < STILL_OUT_MS) return;
  const R = schema.temperatureReadings,
    CA = schema.haccpCorrectiveActions,
    N = schema.notifications;
  // Hors plage sans interruption : début de la série en cours (chaque changement d'état est gardé au registre).
  const mine = and(eq(R.sensorId, s.id), isNull(R.cancelledAt), gte(R.readAt, o.detectedAt));
  const [back] = await tx
    .select({ at: R.readAt })
    .from(R)
    .where(and(mine, eq(R.conform, true)))
    .orderBy(desc(R.readAt))
    .limit(1);
  const [start] = await tx
    .select({ at: R.readAt })
    .from(R)
    .where(and(mine, back ? gt(R.readAt, back.at) : undefined))
    .orderBy(asc(R.readAt))
    .limit(1);
  if (!start || o.at.getTime() - new Date(start.at).getTime() < STILL_OUT_MS) return;
  const { revenu: rechute, retours } = await dejaDit(tx, s.establishmentId, o.caId);
  const [untouched] = await tx
    .select({ id: CA.id })
    .from(CA)
    .where(and(eq(CA.id, o.caId), isNull(CA.closedAt), isNull(CA.proposedAt)));
  if (!untouched && !rechute) return;
  const who = await membersWith(tx, s.organizationId, "haccp.manage", s.establishmentId);
  const href = `/haccp/actions-correctives?e=${s.establishmentId}`;
  if (who.length && !rechute) {
    const [seen] = await tx
      .select({ id: N.id })
      .from(N)
      .where(
        and(
          eq(N.organizationId, s.organizationId),
          inArray(N.userId, who),
          eq(N.kind, "temperature_hors_plage"),
          eq(N.href, href),
          // Le nom de l'équipement ouvre le titre ; une lecture suffit, même celle d'une alerte de la même heure.
          sql`starts_with(${N.title}, ${`${q.name} : `})`,
          gte(N.createdAt, o.detectedAt),
          isNotNull(N.readAt),
          sql`${N.readAt} <> ${N.createdAt}`, // éteinte toute seule : personne ne l'a lue
        ),
      )
      .limit(1);
    if (seen) return;
  }
  const A = schema.haccpLateAlerts;
  const title =
    `${q.name} : ${rechute ? "de nouveau" : "toujours"} hors plage depuis plus d'une heure (${formatTemperature(o.t)})`.slice(
      0,
      200,
    );
  // Ni responsable ni tablette pour la recevoir (C16-207) : rien n'est noté, la mesure suivante réessaie.
  await ifSomeoneTold(tx as unknown as DB, async (tx) => {
    const [mark] = await tx
      .insert(A)
      .values({
        organizationId: s.organizationId,
        establishmentId: s.establishmentId,
        day: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(o.detectedAt),
        taskKey: `ca:${o.caId}:toujours${retours ? `:${retours + 1}` : ""}`,
        title,
      })
      .onConflictDoNothing()
      .returning({ id: A.id });
    if (!mark) return false;
    const alert = {
      kind: "temperature_hors_plage",
      title,
      body: `${rechute ? "Il était revenu dans sa plage, puis il en est ressorti" : "Aucune action n'est encore notée"} (plage ${formatRange(q.tempMin, q.tempMax)}). Vérifier la porte, le chargement et le groupe froid, puis mettre les produits à l'abri.`,
    };
    const told = await dispatchNotification(tx, s.organizationId, who, { category: "hygiene", href, ...alert });
    const tablets = await pushToHaccpTablets(tx, s.organizationId, s.establishmentId, { ...alert, href: "/haccp" });
    if (!tablets) mustReach(told);
    return true;
  });
}

/**
 * Frigo revenu dans sa plage (appli HACCP, tour 175) : l'alerte partait à 1 h du matin, puis « toujours hors plage », et plus rien.
 * Le responsable se déplaçait pour un froid revenu depuis une heure. Dit une fois par écart, puis après chaque « hors
 * plage » reparti entre-temps. Une mesure ancienne renvoyée par la passerelle ne dit rien. L'écart reste à clore.
 */
async function warnBackInRangeTx(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  s: typeof schema.temperatureSensors.$inferSelect,
  q: typeof schema.equipment.$inferSelect,
  o: { at: Date; now: Date; t: string },
) {
  if (o.now.getTime() - o.at.getTime() > LATE_MS) return;
  const R = schema.temperatureReadings,
    CA = schema.haccpCorrectiveActions,
    A = schema.haccpLateAlerts;
  const [open] = await tx
    .select({ id: CA.id, detectedAt: CA.detectedAt })
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, s.organizationId),
        eq(CA.source, "sonde_hors_plage"),
        isNull(CA.closedAt),
        like(CA.dedupKey, `sonde_hors_plage:${s.id}:%`),
      ),
    )
    .orderBy(desc(CA.detectedAt))
    .limit(1);
  if (!open) return;
  const mine = and(eq(R.sensorId, s.id), isNull(R.cancelledAt), lt(R.readAt, o.at));
  const [good] = await tx
    .select({ at: R.readAt })
    .from(R)
    .where(and(mine, eq(R.conform, true)))
    .orderBy(desc(R.readAt))
    .limit(1);
  const [run] = await tx
    .select({
      start: sql<string | null>`min(${R.readAt})::text`,
      hot: sql<string | null>`(max(${R.temperature}) FILTER (WHERE ${R.temperature} > ${R.tempMax}))::text`,
      cold: sql<string | null>`(min(${R.temperature}) FILTER (WHERE ${R.temperature} < ${R.tempMin}))::text`,
    })
    .from(R)
    .where(and(mine, eq(R.conform, false), good ? gt(R.readAt, good.at) : undefined));
  if (!run?.start) return;
  const dit = await dejaDit(tx, s.establishmentId, open.id);
  if (dit.revenu) return;
  const title = `${q.name} : revenu à ${formatTemperature(o.t)}`.slice(0, 200);
  const minutes = Math.max(1, Math.round((o.at.getTime() - new Date(run.start).getTime()) / 60_000));
  const extreme = run.hot
    ? `, jusqu'à ${formatTemperature(run.hot)}`
    : run.cold
      ? `, jusqu'à ${formatTemperature(run.cold)}`
      : "";
  await ifSomeoneTold(tx as unknown as DB, async (tx) => {
    const [mark] = await tx
      .insert(A)
      .values({
        organizationId: s.organizationId,
        establishmentId: s.establishmentId,
        day: jourParis(new Date(open.detectedAt)),
        taskKey: `ca:${open.id}:revenu${dit.retours ? `:${dit.retours + 1}` : ""}`,
        title,
      })
      .onConflictDoNothing()
      .returning({ id: A.id });
    if (!mark) return false;
    const alert = {
      kind: "temperature_revenue",
      title,
      body: `Resté ${dureeMinutes(minutes)} hors plage${extreme}. Contrôlez les produits avant de les garder, puis notez ce qui a été fait.`,
    };
    const who = await membersWith(tx, s.organizationId, "haccp.manage", s.establishmentId);
    const href = `/haccp/actions-correctives?e=${s.establishmentId}`;
    const told = await dispatchNotification(tx, s.organizationId, who, { category: "hygiene", href, ...alert });
    const tablets = await pushToHaccpTablets(tx, s.organizationId, s.establishmentId, { ...alert, href: "/haccp" });
    if (!tablets) mustReach(told);
    return true;
  });
}

/**
 * Mesure transmise par une sonde (sans session : le jeton fait foi). Refusée si la sonde ou son équipement est archivé.
 * Le relevé porte la plage de l'équipement au moment de la mesure.
 */
export async function ingestSensorReading(
  token: string,
  payload: { temperature: unknown; measuredAt?: unknown },
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<IngestResult> {
  const [row] = await dbx
    .select({ sensor: schema.temperatureSensors, equipment: schema.equipment })
    .from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .where(
      and(
        eq(schema.temperatureSensors.tokenHash, hashSensorToken(token)),
        organisationOuverte(schema.temperatureSensors.organizationId),
      ),
    );
  if (!row || row.sensor.archivedAt) throw new SensorAuthError("Jeton de sonde inconnu ou sonde archivée.");
  return ingestForSensor(row, payload, now, dbx);
}

async function ingestForSensor(
  row: { sensor: typeof schema.temperatureSensors.$inferSelect; equipment: typeof schema.equipment.$inferSelect },
  payload: { temperature: unknown; measuredAt?: unknown },
  now: Date,
  dbx: DB,
): Promise<IngestResult> {
  if (row.equipment.archivedAt || !row.equipment.tempTracked)
    throw new HaccpError("Équipement archivé ou non suivi en température.");
  let t: string;
  try {
    t = parseSensorTemperature(payload.temperature, row.equipment.tempMax);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
  let at: Date;
  try {
    at = sensorMeasuredAt(payload.measuredAt, now);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
  const s = row.sensor,
    q = row.equipment;
  const conform = isConform(t, q.tempMin, q.tempMax);
  const r = schema.temperatureReadings;
  return dbx.transaction(async (tx) => {
    // Verrou de la sonde : deux mesures simultanées ne créent pas deux relevés.
    await tx
      .select({ id: schema.temperatureSensors.id })
      .from(schema.temperatureSensors)
      .where(eq(schema.temperatureSensors.id, s.id))
      .for("update");
    // C01-168 : réponse perdue, la passerelle renvoie la même mesure datée. Hors plage, elle entrait deux fois au registre.
    if (payload.measuredAt) {
      const [same] = await tx
        .select({ id: r.id })
        .from(r)
        .where(and(eq(r.sensorId, s.id), eq(r.readAt, at), eq(r.temperature, t), isNull(r.cancelledAt)))
        .limit(1);
      if (same) return { stored: false, conform, readingId: same.id, correctiveActionId: null };
    }
    // Dernière mesure avant celle-ci, pas la plus récente : une passerelle revenue en ligne envoie d'abord l'heure actuelle,
    // puis ses mesures gardées. Comparées à la plus récente, elles étaient toutes jetées et la coupure restait un trou (C01-222).
    const [last] = await tx
      .select({ at: r.readAt, conform: r.conform })
      .from(r)
      .where(and(eq(r.sensorId, s.id), isNull(r.cancelledAt), lte(r.readAt, at)))
      .orderBy(desc(r.readAt))
      .limit(1);
    const keep = keepSensorReading({
      conform,
      lastKept: last ? { at: new Date(last.at), conform: last.conform } : null,
      at,
      keepEveryMinutes: s.keepEveryMinutes,
    });
    if (!s.lastSeenAt || at > new Date(s.lastSeenAt))
      await tx
        .update(schema.temperatureSensors)
        .set({ lastSeenAt: at, lastTemperature: t })
        .where(eq(schema.temperatureSensors.id, s.id));
    if (!keep) return { stored: false, conform, readingId: null, correctiveActionId: null };
    const [reading] = await tx
      .insert(r)
      .values({
        organizationId: s.organizationId,
        establishmentId: s.establishmentId,
        equipmentId: q.id,
        readAt: at,
        temperature: t,
        tempMin: q.tempMin,
        tempMax: q.tempMax,
        conform,
        correctiveAction: null,
        comment: null,
        recordedBy: null,
        sensorId: s.id,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: s.organizationId,
      userId: null,
      action: "temperature.sensor_record",
      entityType: "temperature_reading",
      entityId: reading!.id,
      after: reading,
    });
    let ca: string | null = null;
    if (conform && last && !last.conform) await warnBackInRangeTx(tx, s, q, { at, now, t });
    if (!conform) {
      // Un épisode hors plage = une action corrective par sonde ; après clôture, un nouvel écart en rouvre une. C01-078 : un
      // écart jamais clos ne rend pas la sonde muette. Température revenue dans la plage puis ressortie plus de 12 h après le
      // dernier écart : c'est une autre panne, un nouvel écart s'ouvre et l'équipe est prévenue (un cycle de dégivrage non).
      const CA = schema.haccpCorrectiveActions;
      const [pending] = await tx
        .select({ id: CA.id, detectedAt: CA.detectedAt })
        .from(CA)
        .where(
          and(
            eq(CA.organizationId, s.organizationId),
            eq(CA.source, "sonde_hors_plage"),
            isNull(CA.closedAt),
            like(CA.dedupKey, `sonde_hors_plage:${s.id}:%`),
          ),
        )
        .orderBy(desc(CA.detectedAt))
        .limit(1);
      const newEpisode =
        !!pending && !!last?.conform && at.getTime() - new Date(pending.detectedAt).getTime() > NEW_EPISODE_MS;
      if (pending && !newEpisode) {
        ca = pending.id;
        await warnStillOutTx(tx, s, q, { caId: ca, detectedAt: new Date(pending.detectedAt), at, now, t });
      } else {
        ca = await openCorrectiveActionTx(tx, {
          organizationId: s.organizationId,
          establishmentId: s.establishmentId,
          source: "sonde_hors_plage",
          sourceId: reading!.id,
          dedupKey: `sonde_hors_plage:${s.id}:${reading!.id}`,
          title: `${q.name} : ${formatTemperature(t)} (plage ${formatRange(q.tempMin, q.tempMax)})`,
          detail: `Mesure de la sonde « ${s.name} ». Vérifier la porte, le chargement et le groupe froid ; contrôler les produits (température à cœur) avant de décider de les garder ou de les jeter.`,
          detectedAt: at,
        });
        // Début d'écart : les responsables HACCP de l'établissement sont prévenus tout de suite (cloche, e-mail, téléphone selon leurs préférences),
        // une seule fois par épisode (pas une alerte par mesure tant que l'action corrective est ouverte).
        const who = await membersWith(tx, s.organizationId, "haccp.manage", s.establishmentId);
        // Mesure reçue en retard : l'heure est dite, pour ne pas faire croire à une panne en cours (C01-223).
        const late = now.getTime() - at.getTime() > LATE_MS ? aMoment(at, now) : null;
        const alert = {
          title: `${q.name} : ${formatTemperature(t)} hors plage${late ? ` ${late}` : ""}`,
          body: `${late ? "Mesure reçue en retard, après une coupure. " : ""}Mesure de la sonde « ${s.name} » (plage ${formatRange(q.tempMin, q.tempMax)}). Vérifier la porte, le chargement et le groupe froid.`,
          href: `/haccp/actions-correctives?e=${s.establishmentId}`,
        };
        await dispatchNotification(tx, s.organizationId, who, {
          category: "hygiene",
          kind: "temperature_hors_plage",
          ...alert,
        });
        // AP2-11 (v0.776) : la tablette HACCP de la cuisine est prévenue aussi (pas seulement les téléphones des responsables).
        await pushToHaccpTablets(tx, s.organizationId, s.establishmentId, {
          ...alert,
          href: "/haccp",
          kind: "temperature_hors_plage",
        });
      }
    }
    return { stored: true, conform, readingId: reading!.id, correctiveActionId: ca };
  });
}

/** Démonstration seulement (organisation is_demo) : envoie une mesure comme le ferait une sonde. */
export async function simulateSensorReading(
  ctx: AccessContext,
  id: string,
  temperature: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const s = await loadSensor(ctx, id, dbx);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  if (!org?.isDemo)
    throw new HaccpError(
      "La mesure de démonstration n'existe que dans l'organisation de démonstration : une vraie sonde transmet elle-même ses mesures.",
    );
  if (s.archivedAt) throw new HaccpError("Sonde archivée.");
  const [equipment] = await dbx.select().from(schema.equipment).where(eq(schema.equipment.id, s.equipmentId));
  // Même chemin que l'appel HTTPS d'une sonde (après la vérification du jeton).
  return ingestForSensor({ sensor: s, equipment: equipment! }, { temperature }, now, dbx);
}
