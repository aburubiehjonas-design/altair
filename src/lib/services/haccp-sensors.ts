/**
 * Sondes de température connectées (v0.136).
 * - Une sonde est rattachée à un équipement suivi ; elle transmet ses mesures à POST /api/haccp/sondes avec son jeton.
 * - Chaque mesure conservée devient un relevé HACCP (horodaté, jamais modifié) signé « Sonde … » au lieu d'une personne.
 * - Hors plage : relevé non conforme ET action corrective ouverte au registre (une par épisode, close par l'équipe).
 * - Aucun fabricant intégré ni vérifié : point d'entrée générique (INTEGRATION_REGISTRY.md). Une mesure de démonstration
 *   n'est possible que dans une organisation de démonstration (is_demo).
 */
import { and, asc, desc, eq, gte, inArray, isNull, like, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { isConform, parseTemperature, formatRange } from "@/lib/haccp/rules";
import { hashSensorToken, keepSensorReading, newSensorToken, sensorMeasuredAt, sensorSilent } from "@/lib/haccp/automation";
import { HaccpError } from "@/lib/haccp/errors";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { openCorrectiveActionTx } from "./haccp-corrective";
import { dispatchNotification, membersWith } from "./notification-center";
import { reportIssue } from "./maintenance";
import { dataGaps, formatDuration, furtherFromRange, LOW_BATTERY_PCT, minutesBetween, parseDisruptive, parseShelly, parseTtn, SENSOR_VENDORS, VendorPayloadError, type SensorVendor, type VendorMeasure } from "@/lib/haccp/sensor-vendors";

const X = schema.temperatureExcursions;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type SensorRow = typeof schema.temperatureSensors.$inferSelect;
type EquipmentRow = typeof schema.equipment.$inferSelect;
const fr = (t: string) => t.replace(".", ",");
const fmtParis = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const settingsShape = {
  keepEveryMinutes: z.coerce.number().int().min(1, "Intervalle : 1 à 240 minutes").max(240, "Intervalle : 1 à 240 minutes").default(15),
  alertAfterMinutes: z.coerce.number().int().min(0, "Délai de tolérance : 0 à 240 minutes").max(240, "Délai de tolérance : 0 à 240 minutes").default(0),
  silentAfterMinutes: z.coerce.number().int().min(15, "Sonde muette après : 15 à 1440 minutes").max(1440, "Sonde muette après : 15 à 1440 minutes").default(120),
};
const keepBelowSilent = (v: { keepEveryMinutes: number; silentAfterMinutes: number }) => v.keepEveryMinutes < v.silentAfterMinutes;
const keepMsg = { message: "L'intervalle entre deux relevés gardés doit être plus court que le délai « sonde muette »." };

export const sensorSchema = z.object({
  equipmentId: z.string().uuid("Équipement obligatoire"),
  name: z.string().trim().min(1, "Nom de la sonde obligatoire").max(80),
  /** Passerelle d'un fabricant et identifiant de l'appareil chez lui (sinon : jeton propre à la sonde). */
  gatewayId: z.string().uuid().optional().nullable().transform((v) => v || null),
  externalId: z.string().trim().max(80).optional().nullable().transform((v) => v || null),
  ...settingsShape,
}).refine(keepBelowSilent, keepMsg).refine((v) => !v.gatewayId === !v.externalId, { message: "Indiquez l'identifiant de l'appareil chez le fabricant." });

export const sensorSettingsSchema = z.object(settingsShape).refine(keepBelowSilent, keepMsg);

async function loadSensor(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Sonde introuvable.");
  const [s] = await dbx.select().from(schema.temperatureSensors).where(and(eq(schema.temperatureSensors.id, id), eq(schema.temperatureSensors.organizationId, ctx.organizationId)));
  if (!s) throw new HaccpError("Sonde introuvable.");
  await requireEstablishment(ctx, s.establishmentId, dbx);
  return s;
}

export async function listSensors(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = schema.temperatureSensors;
  const rows = await dbx.select({ sensor: s, equipmentName: schema.equipment.name, tempMin: schema.equipment.tempMin, tempMax: schema.equipment.tempMax, gatewayName: schema.temperatureSensorGateways.name, vendor: schema.temperatureSensorGateways.vendor })
    .from(s).innerJoin(schema.equipment, eq(schema.equipment.id, s.equipmentId)).leftJoin(schema.temperatureSensorGateways, eq(schema.temperatureSensorGateways.id, s.gatewayId))
    .where(and(eq(s.organizationId, ctx.organizationId), eq(s.establishmentId, establishmentId)))
    .orderBy(asc(s.archivedAt), asc(schema.equipment.position), asc(s.name));
  return rows.map((r) => {
    const { tokenHash: _h, ...sensor } = r.sensor;
    return {
      sensor, equipmentName: r.equipmentName, range: formatRange(r.tempMin, r.tempMax), gatewayName: r.gatewayName, vendor: r.vendor,
      silent: !sensor.archivedAt && sensorSilent(sensor.lastSeenAt, sensor.createdAt, now, sensor.silentAfterMinutes),
      lowBattery: sensor.batteryPct !== null && sensor.batteryPct <= LOW_BATTERY_PCT,
      lastConform: sensor.lastTemperature === null ? null : isConform(sensor.lastTemperature, r.tempMin, r.tempMax),
    };
  });
}

/** Crée une sonde : le jeton n'est rendu qu'ici, une seule fois. */
export async function createSensor(ctx: AccessContext, input: z.input<typeof sensorSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const data = sensorSchema.parse(input);
  const [e] = await dbx.select().from(schema.equipment).where(and(eq(schema.equipment.id, data.equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new HaccpError("Équipement introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  if (e.archivedAt || !e.tempTracked) throw new HaccpError("Choisissez un équipement suivi en température (non archivé).");
  if (data.gatewayId) {
    const g = await loadGateway(ctx, data.gatewayId, dbx);
    if (g.archivedAt) throw new HaccpError("Passerelle archivée.");
    if (g.establishmentId !== e.establishmentId) throw new HaccpError("La passerelle et l'équipement doivent être dans le même établissement.");
    const [dup] = await dbx.select({ id: schema.temperatureSensors.id }).from(schema.temperatureSensors).where(and(eq(schema.temperatureSensors.gatewayId, g.id), eq(schema.temperatureSensors.externalId, data.externalId!)));
    if (dup) throw new HaccpError("Cet appareil est déjà rattaché à une sonde.");
  }
  const t = newSensorToken();
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.temperatureSensors).values({
      organizationId: ctx.organizationId, establishmentId: e.establishmentId, equipmentId: e.id, name: data.name, tokenHash: t.hash, tokenHint: t.hint,
      keepEveryMinutes: data.keepEveryMinutes, alertAfterMinutes: data.alertAfterMinutes, silentAfterMinutes: data.silentAfterMinutes,
      gatewayId: data.gatewayId, externalId: data.externalId, createdBy: ctx.userId,
    }).returning();
    if (data.gatewayId) {
      // L'appareil n'est plus « inconnu » sur sa passerelle.
      await tx.execute(sql`UPDATE temperature_sensor_gateways SET unknown_devices = COALESCE((SELECT jsonb_agg(d) FROM jsonb_array_elements(unknown_devices) d WHERE d->>'externalId' <> ${data.externalId}), '[]'::jsonb) WHERE id = ${data.gatewayId}`);
    }
    const { tokenHash: _h, ...safe } = row!;
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "temperature_sensor.create", entityType: "temperature_sensor", entityId: row!.id, after: safe });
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
    await tx.update(schema.temperatureSensors).set({ tokenHash: t.hash, tokenHint: t.hint }).where(eq(schema.temperatureSensors.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "temperature_sensor.rotate_token", entityType: "temperature_sensor", entityId: id, after: { tokenHint: t.hint } });
  });
  return t.token;
}

export async function setSensorArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const s = await loadSensor(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.temperatureSensors).set({ archivedAt: archived ? new Date() : null }).where(eq(schema.temperatureSensors.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: archived ? "temperature_sensor.archive" : "temperature_sensor.restore", entityType: "temperature_sensor", entityId: id, before: { archivedAt: s.archivedAt } });
  });
}

/** Réglages d'une sonde : intervalle de conservation, délai de tolérance avant alerte, délai « sonde muette ». */
export async function updateSensorSettings(ctx: AccessContext, id: string, input: z.input<typeof sensorSettingsSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const s = await loadSensor(ctx, id, dbx);
  const d = sensorSettingsSchema.parse(input);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.temperatureSensors).set(d).where(eq(schema.temperatureSensors.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "temperature_sensor.settings", entityType: "temperature_sensor", entityId: id,
      before: { keepEveryMinutes: s.keepEveryMinutes, alertAfterMinutes: s.alertAfterMinutes, silentAfterMinutes: s.silentAfterMinutes }, after: d });
  });
}

export class SensorAuthError extends Error {}

export type IngestResult = { stored: boolean; conform: boolean; readingId: string | null; correctiveActionId: string | null };

/**
 * Mesure transmise par une sonde (sans session : le jeton fait foi). Refusée si la sonde ou son équipement est archivé.
 * Le relevé porte la plage de l'équipement au moment de la mesure.
 */
type SensorPayload = { temperature: unknown; measuredAt?: unknown; batteryPct?: number | null; signalPct?: number | null };

export async function ingestSensorReading(token: string, payload: SensorPayload, now: Date = new Date(), dbx: DB = defaultDb): Promise<IngestResult> {
  const [row] = await dbx.select({ sensor: schema.temperatureSensors, equipment: schema.equipment }).from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .where(eq(schema.temperatureSensors.tokenHash, hashSensorToken(token)));
  if (!row || row.sensor.archivedAt) throw new SensorAuthError("Jeton de sonde inconnu ou sonde archivée.");
  return ingestForSensor(row, payload, now, dbx);
}

async function ingestForSensor(row: { sensor: typeof schema.temperatureSensors.$inferSelect; equipment: typeof schema.equipment.$inferSelect }, payload: SensorPayload, now: Date, dbx: DB): Promise<IngestResult> {
  if (row.equipment.archivedAt || !row.equipment.tempTracked) throw new HaccpError("Équipement archivé ou non suivi en température.");
  const raw = typeof payload.temperature === "number" ? String(payload.temperature) : typeof payload.temperature === "string" ? payload.temperature : "";
  let t: string;
  try { t = parseTemperature(raw); } catch (e) { throw new HaccpError((e as Error).message); }
  let at: Date;
  try { at = sensorMeasuredAt(payload.measuredAt, now); } catch (e) { throw new HaccpError((e as Error).message); }
  const s = row.sensor, q = row.equipment;
  const conform = isConform(t, q.tempMin, q.tempMax);
  const r = schema.temperatureReadings;
  return dbx.transaction(async (tx) => {
    // Verrou de la sonde : deux mesures simultanées ne créent pas deux relevés.
    await tx.select({ id: schema.temperatureSensors.id }).from(schema.temperatureSensors).where(eq(schema.temperatureSensors.id, s.id)).for("update");
    const [last] = await tx.select({ at: r.readAt, conform: r.conform }).from(r).where(and(eq(r.sensorId, s.id), isNull(r.cancelledAt))).orderBy(desc(r.readAt)).limit(1);
    const keep = keepSensorReading({ conform, lastKept: last ? { at: new Date(last.at), conform: last.conform } : null, at, keepEveryMinutes: s.keepEveryMinutes });
    if (!s.lastSeenAt || at > new Date(s.lastSeenAt)) await tx.update(schema.temperatureSensors).set({ lastSeenAt: at, lastTemperature: t }).where(eq(schema.temperatureSensors.id, s.id));
    if (payload.batteryPct != null || payload.signalPct != null) await recordHealth(tx, s, q.name, { batteryPct: payload.batteryPct ?? null, signalPct: payload.signalPct ?? null }, at);
    // Retour dans la plage : le dépassement en cours se termine (même si la mesure n'est pas gardée comme relevé).
    if (conform) await tx.update(X).set({ endedAt: at }).where(and(eq(X.sensorId, s.id), isNull(X.endedAt), sql`${X.lastOutAt} <= ${at}`));
    if (!keep) return { stored: false, conform, readingId: null, correctiveActionId: null };
    const [reading] = await tx.insert(r).values({
      organizationId: s.organizationId, establishmentId: s.establishmentId, equipmentId: q.id, readAt: at, temperature: t, tempMin: q.tempMin, tempMax: q.tempMax,
      conform, correctiveAction: null, comment: null, recordedBy: null, sensorId: s.id,
    }).returning();
    await writeAudit(tx, { organizationId: s.organizationId, userId: null, action: "temperature.sensor_record", entityType: "temperature_reading", entityId: reading!.id, after: reading });
    let ca: string | null = null;
    if (!conform) {
      // Dépassement : ouvert au premier relevé hors plage, prolongé ensuite (durée, pic).
      const [open] = await tx.select().from(X).where(and(eq(X.sensorId, s.id), isNull(X.endedAt))).limit(1);
      const exc = open
        ? (await tx.update(X).set({ lastOutAt: at > new Date(open.lastOutAt) ? at : new Date(open.lastOutAt), peakTemperature: furtherFromRange(open.peakTemperature, t, q.tempMax), outCount: open.outCount + 1 })
          .where(eq(X.id, open.id)).returning())[0]!
        : (await tx.insert(X).values({ organizationId: s.organizationId, establishmentId: s.establishmentId, sensorId: s.id, equipmentId: q.id, startedAt: at, lastOutAt: at,
          peakTemperature: t, tempMin: q.tempMin, tempMax: q.tempMax }).returning())[0]!;
      ca = exc.correctiveActionId;
      // Délai de tolérance (ex. porte ouverte pendant une livraison) : l'alerte part quand le dépassement dure au moins N minutes.
      const lasted = minutesBetween(new Date(exc.startedAt), at);
      // Action corrective déjà close alors que la température est encore hors plage : une nouvelle est ouverte.
      const caClosed = ca ? !!(await tx.select({ closedAt: schema.haccpCorrectiveActions.closedAt }).from(schema.haccpCorrectiveActions).where(eq(schema.haccpCorrectiveActions.id, ca)))[0]?.closedAt : false;
      if ((!exc.alertedAt && lasted >= s.alertAfterMinutes) || caClosed) ca = await alertExcursion(tx, s, q, exc, t, at, caClosed);
    }
    return { stored: true, conform, readingId: reading!.id, correctiveActionId: ca };
  });
}

/** Démonstration seulement (organisation is_demo) : envoie une mesure comme le ferait une sonde. */
export async function simulateSensorReading(ctx: AccessContext, id: string, temperature: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const s = await loadSensor(ctx, id, dbx);
  const [org] = await dbx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
  if (!org?.isDemo) throw new HaccpError("La mesure de démonstration n'existe que dans l'organisation de démonstration : une vraie sonde transmet elle-même ses mesures.");
  if (s.archivedAt) throw new HaccpError("Sonde archivée.");
  const [equipment] = await dbx.select().from(schema.equipment).where(eq(schema.equipment.id, s.equipmentId));
  // Même chemin que l'appel HTTPS d'une sonde (après la vérification du jeton).
  return ingestForSensor({ sensor: s, equipment: equipment! }, { temperature }, now, dbx);
}

/** Sondes actives de toutes les organisations (planificateur) avec leur équipement. */
export async function activeSensorsForScan(dbx: DB = defaultDb) {
  return dbx.select({ sensor: schema.temperatureSensors, equipmentName: schema.equipment.name }).from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .where(and(isNull(schema.temperatureSensors.archivedAt), isNull(schema.equipment.archivedAt)));
}


/* ──────────────── Alertes : dépassement, pile, réseau ──────────────── */

/** Personnes prévenues d'une alerte de température : responsables HACCP de l'établissement (droit haccp.manage). */
async function hygieneRecipients(tx: Tx | DB, organizationId: string, establishmentId: string) {
  return membersWith(tx, organizationId, "haccp.manage", establishmentId);
}

/**
 * Dépassement confirmé (délai de tolérance écoulé) : action corrective (une par épisode, réutilisée si une précédente n'est
 * pas close) et notification immédiate aux responsables HACCP, avec l'équipement, la température et la durée.
 */
async function alertExcursion(tx: Tx, s: SensorRow, q: EquipmentRow, exc: typeof X.$inferSelect, t: string, at: Date, reopen = false): Promise<string> {
  const CA = schema.haccpCorrectiveActions;
  const lasted = minutesBetween(new Date(exc.startedAt), at);
  const since = lasted ? ` depuis ${formatDuration(lasted)}` : "";
  const [pending] = await tx.select({ id: CA.id }).from(CA)
    .where(and(eq(CA.organizationId, s.organizationId), eq(CA.source, "sonde_hors_plage"), isNull(CA.closedAt), like(CA.dedupKey, `sonde_hors_plage:${s.id}:%`))).limit(1);
  const ca = pending ? pending.id : await openCorrectiveActionTx(tx, {
    organizationId: s.organizationId, establishmentId: s.establishmentId, source: "sonde_hors_plage", sourceId: exc.id,
    dedupKey: `sonde_hors_plage:${s.id}:${exc.id}${reopen ? `:${at.getTime()}` : ""}`,
    title: `${q.name} : ${fr(t)} °C (plage ${formatRange(q.tempMin, q.tempMax)})${since}`,
    detail: `Mesure de la sonde « ${s.name} », hors plage depuis ${fmtParis(new Date(exc.startedAt))}. Vérifier la porte, le chargement et le groupe froid ; contrôler les produits (température à cœur) avant de décider de les garder ou de les jeter. Si l'équipement est en cause, déclarer une panne depuis HACCP › Sondes.`,
    detectedAt: at,
  });
  await tx.update(X).set({ alertedAt: at, correctiveActionId: ca }).where(eq(X.id, exc.id));
  const to = await hygieneRecipients(tx, s.organizationId, s.establishmentId);
  if (to.length) await dispatchNotification(tx, s.organizationId, to, { category: "hygiene", kind: "temperature_hors_plage",
    title: `${q.name} : ${fr(t)} °C, hors plage${since}`, body: `Sonde « ${s.name} » · plage ${formatRange(q.tempMin, q.tempMax)}. Action corrective ouverte.`, href: "/haccp/sondes" });
  return ca;
}

/** Pile et réseau transmis par le capteur. Pile sous le seuil : une notification par sonde et par jour, jamais une estimation. */
async function recordHealth(tx: Tx, s: SensorRow, equipmentName: string, h: { batteryPct: number | null; signalPct: number | null }, at: Date) {
  const set: Partial<SensorRow> = {};
  if (h.batteryPct !== null) { set.batteryPct = h.batteryPct; set.batteryAt = at; }
  if (h.signalPct !== null) set.signalPct = h.signalPct;
  await tx.update(schema.temperatureSensors).set(set).where(eq(schema.temperatureSensors.id, s.id));
  if (h.batteryPct === null || h.batteryPct > LOW_BATTERY_PCT) return;
  const wasLow = s.batteryPct !== null && s.batteryPct <= LOW_BATTERY_PCT && s.batteryAt && new Date(s.batteryAt).toDateString() === at.toDateString();
  if (wasLow) return;
  const to = await hygieneRecipients(tx, s.organizationId, s.establishmentId);
  if (to.length) await dispatchNotification(tx, s.organizationId, to, { category: "hygiene", kind: "sonde_pile_faible",
    title: `Pile faible : sonde « ${s.name} » (${h.batteryPct} %)`, body: `${equipmentName}. Remplacer la pile ou le capteur avant qu'il ne cesse d'émettre ; relevés à la main en attendant.`, href: "/haccp/sondes" });
}

/* ──────────────── Passerelles de fabricants ──────────────── */

export const gatewaySchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  vendor: z.enum(SENSOR_VENDORS.map((v) => v.code) as [SensorVendor, ...SensorVendor[]], { message: "Fabricant invalide" }),
  name: z.string().trim().min(1, "Nom obligatoire").max(80),
});

async function loadGateway(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Passerelle introuvable.");
  const G = schema.temperatureSensorGateways;
  const [g] = await dbx.select().from(G).where(and(eq(G.id, id), eq(G.organizationId, ctx.organizationId)));
  if (!g) throw new HaccpError("Passerelle introuvable.");
  await requireEstablishment(ctx, g.establishmentId, dbx);
  return g;
}

export type UnknownDevice = { externalId: string; lastSeenAt: string; temperature: string | null };

export async function listGateways(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const G = schema.temperatureSensorGateways;
  const rows = await dbx.select().from(G).where(and(eq(G.organizationId, ctx.organizationId), eq(G.establishmentId, establishmentId))).orderBy(asc(G.archivedAt), asc(G.name));
  return rows.map(({ tokenHash: _h, ...g }) => ({ ...g, unknownDevices: (g.unknownDevices as UnknownDevice[]) ?? [] }));
}

/** Crée une passerelle : son jeton (dans l'adresse à coller chez le fabricant) n'est rendu qu'ici, une seule fois. */
export async function createGateway(ctx: AccessContext, input: z.input<typeof gatewaySchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const d = gatewaySchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const t = newSensorToken();
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.temperatureSensorGateways).values({ organizationId: ctx.organizationId, establishmentId: d.establishmentId, vendor: d.vendor, name: d.name,
      tokenHash: t.hash, tokenHint: t.hint, createdBy: ctx.userId }).returning();
    const { tokenHash: _h, ...safe } = row!;
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "sensor_gateway.create", entityType: "temperature_sensor_gateway", entityId: row!.id, after: safe });
    return { gateway: safe, token: t.token };
  });
}

export async function setGatewayArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const g = await loadGateway(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.temperatureSensorGateways).set({ archivedAt: archived ? new Date() : null }).where(eq(schema.temperatureSensorGateways.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: archived ? "sensor_gateway.archive" : "sensor_gateway.restore", entityType: "temperature_sensor_gateway", entityId: id, before: { archivedAt: g.archivedAt } });
  });
}

export type GatewayResult = { status: "stored" | "received" | "unknown_device" | "ignored"; conform?: boolean };

/**
 * Mesure transmise par la passerelle d'un fabricant (sans session : le jeton de la passerelle fait foi).
 * Le format est lu selon le fabricant de la passerelle ; un appareil pas encore rattaché est listé, jamais enregistré.
 */
export async function ingestGatewayPayload(token: string, vendor: SensorVendor, payload: unknown, now: Date = new Date(), dbx: DB = defaultDb): Promise<GatewayResult> {
  const G = schema.temperatureSensorGateways;
  const [g] = await dbx.select().from(G).where(eq(G.tokenHash, hashSensorToken(token)));
  if (!g || g.archivedAt || g.vendor !== vendor) throw new SensorAuthError("Jeton de passerelle inconnu, passerelle archivée ou mauvais fabricant.");
  let m: VendorMeasure | null;
  try {
    m = vendor === "disruptive" ? parseDisruptive(payload) : vendor === "ttn" ? parseTtn(payload) : parseShelly(payload as URLSearchParams);
  } catch (e) {
    if (e instanceof VendorPayloadError) throw new HaccpError(e.message);
    throw e;
  }
  await dbx.update(G).set({ lastSeenAt: now }).where(eq(G.id, g.id));
  if (!m) return { status: "ignored" };
  const [row] = await dbx.select({ sensor: schema.temperatureSensors, equipment: schema.equipment }).from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .where(and(eq(schema.temperatureSensors.gatewayId, g.id), eq(schema.temperatureSensors.externalId, m.externalId)));
  if (!row || row.sensor.archivedAt) {
    if (!row) await noteUnknownDevice(dbx, g.id, g.unknownDevices as UnknownDevice[], { externalId: m.externalId, lastSeenAt: now.toISOString(), temperature: m.temperature });
    return { status: "unknown_device" };
  }
  if (m.temperature === null) {
    await dbx.transaction((tx) => recordHealth(tx, row.sensor, row.equipment.name, { batteryPct: m!.batteryPct, signalPct: m!.signalPct }, now));
    return { status: "received" };
  }
  const r = await ingestForSensor(row, { temperature: m.temperature, measuredAt: m.measuredAt ?? undefined, batteryPct: m.batteryPct, signalPct: m.signalPct }, now, dbx);
  return { status: r.stored ? "stored" : "received", conform: r.conform };
}

async function noteUnknownDevice(dbx: DB, gatewayId: string, current: UnknownDevice[], d: UnknownDevice) {
  const list = [d, ...(current ?? []).filter((x) => x.externalId !== d.externalId)].slice(0, 20);
  await dbx.update(schema.temperatureSensorGateways).set({ unknownDevices: list }).where(eq(schema.temperatureSensorGateways.id, gatewayId));
}

/* ──────────────── Dépassements, trous de données, export ──────────────── */

export async function listExcursions(ctx: AccessContext, establishmentId: string, opts: { from?: Date; limit?: number } = {}, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const CA = schema.haccpCorrectiveActions;
  const rows = await dbx.select({ x: X, sensorName: schema.temperatureSensors.name, equipmentName: schema.equipment.name, caClosedAt: CA.closedAt, caAction: CA.actionTaken,
    caClosedBy: schema.users.displayName, issueStatus: schema.maintenanceIssues.status })
    .from(X).innerJoin(schema.temperatureSensors, eq(schema.temperatureSensors.id, X.sensorId)).innerJoin(schema.equipment, eq(schema.equipment.id, X.equipmentId))
    .leftJoin(CA, eq(CA.id, X.correctiveActionId)).leftJoin(schema.users, eq(schema.users.id, CA.closedBy)).leftJoin(schema.maintenanceIssues, eq(schema.maintenanceIssues.id, X.maintenanceIssueId))
    .where(and(eq(X.organizationId, ctx.organizationId), eq(X.establishmentId, establishmentId), opts.from ? gte(X.startedAt, opts.from) : undefined))
    .orderBy(desc(X.startedAt)).limit(opts.limit ?? 50);
  return rows.map((r) => ({ ...r, ongoing: !r.x.endedAt, minutes: minutesBetween(new Date(r.x.startedAt), r.x.endedAt ? new Date(r.x.endedAt) : now) }));
}

/** Trous de données des 7 derniers jours par sonde active (mesures conservées) : affichés, jamais comblés. */
export async function sensorDataGaps(ctx: AccessContext, establishmentId: string, now: Date = new Date(), days = 7, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const S = schema.temperatureSensors, R = schema.temperatureReadings;
  const sensors = await dbx.select().from(S).where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, establishmentId), isNull(S.archivedAt)));
  if (!sensors.length) return [];
  const since = new Date(now.getTime() - days * 86_400_000);
  const reads = await dbx.select({ sensorId: R.sensorId, at: R.readAt }).from(R)
    .where(and(inArray(R.sensorId, sensors.map((x) => x.id)), isNull(R.cancelledAt), gte(R.readAt, since)));
  return sensors.map((x) => {
    const start = new Date(Math.max(since.getTime(), new Date(x.createdAt).getTime()));
    const times = reads.filter((r) => r.sensorId === x.id).map((r) => new Date(r.at));
    // Les mesures conformes non gardées (intervalle) ne sont pas des trous : la tolérance couvre l'intervalle de conservation.
    return { sensorId: x.id, name: x.name, gaps: dataGaps(times, start, now, Math.max(x.silentAfterMinutes, x.keepEveryMinutes)) };
  }).filter((g) => g.gaps.length);
}

/** Déclare une panne depuis un dépassement (équipement en cause) : la panne est liée au dépassement. */
export async function excursionToMaintenance(ctx: AccessContext, excursionId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(excursionId)) throw new HaccpError("Dépassement introuvable.");
  const [x] = await dbx.select({ x: X, eqName: schema.equipment.name, sensorName: schema.temperatureSensors.name }).from(X)
    .innerJoin(schema.equipment, eq(schema.equipment.id, X.equipmentId)).innerJoin(schema.temperatureSensors, eq(schema.temperatureSensors.id, X.sensorId))
    .where(and(eq(X.id, excursionId), eq(X.organizationId, ctx.organizationId)));
  if (!x) throw new HaccpError("Dépassement introuvable.");
  await requireEstablishment(ctx, x.x.establishmentId, dbx);
  if (x.x.maintenanceIssueId) return { issueId: x.x.maintenanceIssueId, created: false };
  const issue = await reportIssue(ctx, { equipmentId: x.x.equipmentId, severity: "bloquant", title: `Température hors plage (${fr(x.x.peakTemperature)} °C)`,
    description: `Dépassement relevé par la sonde « ${x.sensorName} » depuis le ${fmtParis(new Date(x.x.startedAt))} (plage ${formatRange(x.x.tempMin, x.x.tempMax)}, pic ${fr(x.x.peakTemperature)} °C).` }, null, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(X).set({ maintenanceIssueId: issue.id }).where(and(eq(X.id, excursionId), isNull(X.maintenanceIssueId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "temperature_excursion.maintenance", entityType: "temperature_excursion", entityId: excursionId, after: { maintenanceIssueId: issue.id } });
  });
  return { issueId: issue.id, created: true };
}
