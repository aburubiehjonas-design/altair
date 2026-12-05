/**
 * Formats des fabricants de capteurs (v0.188) : règles pures, sans base de données.
 * Chaque passerelle transmet ses mesures dans le format de son fabricant ; ALTAIR en extrait, sans rien estimer :
 * identifiant de l'appareil, température (°C), date de mesure, pile et réseau s'ils sont transmis.
 * Sources (documentation officielle consultée le 04/12/2026, voir INTEGRATION_REGISTRY.md) :
 * - Disruptive Technologies : Data Connector (POST JSON { event: { eventType, data, targetName }, metadata: { deviceId } }),
 *   événements temperature.value / updateTime, batteryStatus.percentage, networkStatus.signalStrength.
 * - The Things Stack (LoRaWAN, capteurs Milesight, Elsys, Dragino…) : webhook « uplink » JSON
 *   { end_device_ids.device_id, received_at, uplink_message.decoded_payload } ; le nom du champ température dépend du décodeur.
 * - Shelly (Wi-Fi, gamme H&T) : action/webhook HTTP avec jetons ${ev.tC} dans l'adresse (paramètres d'URL).
 */
import { D } from "@/lib/finance";

export type SensorVendor = "disruptive" | "ttn" | "shelly";
export const SENSOR_VENDORS: readonly { code: SensorVendor; label: string; transport: string; hint: string }[] = [
  { code: "disruptive", label: "Disruptive Technologies", transport: "Passerelle cellulaire ou Ethernet (Cloud Connector)",
    hint: "Studio DT › API Integrations › Data Connectors : coller l'adresse ALTAIR comme « Endpoint URL », événements temperature, batteryStatus, networkStatus." },
  { code: "ttn", label: "LoRaWAN (The Things Stack : Milesight, Elsys, Dragino…)", transport: "Passerelle LoRaWAN",
    hint: "Console The Things Stack › Integrations › Webhooks › Custom webhook : format JSON, adresse ALTAIR, message « Uplink message »." },
  { code: "shelly", label: "Shelly (Wi-Fi)", transport: "Wi-Fi direct, sans passerelle",
    hint: "Application Shelly › capteur › Actions : événement « température changée », adresse ALTAIR suivie de &device=<nom du capteur>&tC=${ev.tC}." },
];
export const vendorLabel = (c: string) => SENSOR_VENDORS.find((v) => v.code === c)?.label ?? c;

export type VendorMeasure = {
  externalId: string;
  /** Texte décimal (°C), ou null si l'événement ne porte pas de température (pile, réseau). */
  temperature: string | null;
  measuredAt: string | null;
  batteryPct: number | null;
  signalPct: number | null;
};

export class VendorPayloadError extends Error {}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;

/** Nombre (JSON) ou texte → texte décimal à 2 décimales au plus, sans calcul en flottant. */
export function temperatureText(v: unknown): string | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    return new D(String(v)).toDecimalPlaces(2).toString();
  }
  if (typeof v === "string" && v.trim()) {
    const t = v.trim().replace(",", ".");
    return /^[+-]?\d{1,3}(\.\d+)?$/.test(t) ? new D(t).toDecimalPlaces(2).toString() : null;
  }
  return null;
}

/** Pourcentage entier 0-100 transmis tel quel ; toute autre valeur est ignorée (jamais convertie ni estimée). */
export function percent(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

function deviceId(raw: unknown): string {
  const id = str(raw);
  if (!id || !ID_RE.test(id)) throw new VendorPayloadError("Identifiant d'appareil absent ou illisible.");
  return id;
}

/** Disruptive Technologies (Data Connector). Événement sans intérêt (toucher, présence…) : null. */
export function parseDisruptive(body: unknown): VendorMeasure | null {
  const b = obj(body), ev = obj(b?.event), data = obj(ev?.data), meta = obj(b?.metadata);
  if (!ev || !data) throw new VendorPayloadError("Événement Disruptive Technologies attendu ({ event: { eventType, data } }).");
  const target = str(ev.targetName);
  const externalId = deviceId(meta?.deviceId ?? (target ? target.split("/").pop() : null));
  const type = str(ev.eventType);
  if (type === "temperature") {
    const t = obj(data.temperature);
    const temperature = temperatureText(t?.value);
    if (temperature === null) throw new VendorPayloadError("Température absente de l'événement.");
    return { externalId, temperature, measuredAt: str(t?.updateTime) ?? str(ev.timestamp), batteryPct: null, signalPct: null };
  }
  if (type === "batteryStatus") return { externalId, temperature: null, measuredAt: null, batteryPct: percent(obj(data.batteryStatus)?.percentage), signalPct: null };
  if (type === "networkStatus") return { externalId, temperature: null, measuredAt: null, batteryPct: null, signalPct: percent(obj(data.networkStatus)?.signalStrength) };
  return null;
}

/** Noms usuels du champ température selon les décodeurs LoRaWAN (Milesight, Dragino, Elsys…), dans cet ordre. */
export const TTN_TEMPERATURE_KEYS = ["temperature", "temp", "TempC_SHT", "TempC1", "TempC_DS", "temperature_1", "ext_temperature"] as const;
const TTN_BATTERY_KEYS = ["battery", "battery_level", "BatPct"] as const;

/** The Things Stack (webhook uplink). Message sans température (ex. confirmation) : null si rien d'utile. */
export function parseTtn(body: unknown): VendorMeasure | null {
  const b = obj(body);
  const ids = obj(b?.end_device_ids), up = obj(b?.uplink_message);
  if (!ids || !up) throw new VendorPayloadError("Message « uplink » The Things Stack attendu ({ end_device_ids, uplink_message }).");
  const externalId = deviceId(ids.device_id);
  const dp = obj(up.decoded_payload);
  if (!dp) throw new VendorPayloadError("Mesure non décodée : ajoutez le décodeur du fabricant dans The Things Stack (Payload formatters).");
  let temperature: string | null = null;
  for (const k of TTN_TEMPERATURE_KEYS) { temperature = temperatureText(dp[k]); if (temperature !== null) break; }
  let batteryPct: number | null = null;
  for (const k of TTN_BATTERY_KEYS) { batteryPct = percent(dp[k]); if (batteryPct !== null) break; }
  if (temperature === null && batteryPct === null) return null;
  return { externalId, temperature, measuredAt: str(up.received_at) ?? str(b?.received_at), batteryPct, signalPct: null };
}

/** Shelly (paramètres de l'adresse appelée par l'action du capteur). */
export function parseShelly(params: URLSearchParams): VendorMeasure | null {
  const externalId = deviceId(params.get("device"));
  const temperature = temperatureText(params.get("tC") ?? params.get("temp"));
  const batteryPct = percent(params.get("battery"));
  if (temperature === null && batteryPct === null) throw new VendorPayloadError("Paramètre tC (température en °C) attendu.");
  return { externalId, temperature, measuredAt: null, batteryPct, signalPct: null };
}

/* ──────────────── Dépassements et trous de données ──────────────── */

/** Seuil technique (pas réglementaire) d'alerte « pile faible ». */
export const LOW_BATTERY_PCT = 20;

/** Température la plus éloignée de la plage : au-dessus du maximum, la plus haute ; en dessous du minimum, la plus basse. */
export function furtherFromRange(peak: string, t: string, max: string | null): string {
  const above = max !== null && new D(t).gt(max);
  if (above) return new D(t).gt(peak) ? t : peak;
  return new D(t).lt(peak) ? t : peak;
}

/** Durée en minutes entières entre deux instants (arrondie à la minute inférieure). */
export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 60_000));

/** « 1 h 05 », « 12 min ». */
export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return `${h} h ${String(m).padStart(2, "0")}`;
}

/**
 * Trous de données : périodes de plus de `silentMinutes` entre deux mesures reçues (ou depuis la dernière jusqu'à maintenant).
 * Un trou n'est jamais comblé : il est montré comme « donnée manquante ».
 */
export function dataGaps(times: readonly Date[], from: Date, now: Date, silentMinutes: number): { from: Date; to: Date | null; minutes: number }[] {
  const sorted = [...times].filter((t) => t >= from && t <= now).sort((a, b) => a.getTime() - b.getTime());
  const gaps: { from: Date; to: Date | null; minutes: number }[] = [];
  let prev = from;
  for (const t of sorted) {
    const m = minutesBetween(prev, t);
    if (m > silentMinutes) gaps.push({ from: prev, to: t, minutes: m });
    prev = t;
  }
  const tail = minutesBetween(prev, now);
  if (tail > silentMinutes) gaps.push({ from: prev, to: null, minutes: tail });
  return gaps;
}
