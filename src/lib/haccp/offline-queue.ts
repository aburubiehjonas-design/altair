/**
 * File d'attente des relevés de température saisis sans réseau (v0.172) : gardés sur l'appareil (localStorage), puis
 * envoyés dès que le réseau revient. Chaque relevé porte un identifiant créé sur l'appareil : un renvoi n'est jamais
 * compté deux fois par le serveur. Fonctions pures (stockage passé en paramètre), testées.
 */
import { chiffresLatins, typedNumber } from "@/lib/format/nombre-saisi";
export const OFFLINE_KEY = "altair:haccp:releves-hors-ligne:v1";

export type OfflineEntry = {
  equipmentId: string;
  temperature: string;
  correctiveAction: string;
  comment: string;
  clientRef: string;
};
export type OfflineBatch = {
  id: string;
  establishmentId: string;
  readAt: string;
  entries: OfflineEntry[];
  /** Personne choisie sur la tablette au moment de la saisie (tour 12) ; absente sur un compte. */
  person?: string | null;
  error?: string | null;
};
type Store = Pick<Storage, "getItem" | "setItem">;

export function readQueue(store: Store | null | undefined): OfflineBatch[] {
  try {
    const raw = store?.getItem(OFFLINE_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v)
      ? v.filter(
          (b): b is OfflineBatch =>
            !!b &&
            typeof b === "object" &&
            typeof (b as OfflineBatch).id === "string" &&
            Array.isArray((b as OfflineBatch).entries),
        )
      : [];
  } catch {
    return [];
  }
}

export function writeQueue(store: Store | null | undefined, q: OfflineBatch[]): boolean {
  try {
    store?.setItem(OFFLINE_KEY, JSON.stringify(q));
    return !!store;
  } catch {
    return false;
  }
}

/** Lit le formulaire de tournée : une ligne par équipement dont la température est remplie. */
export function batchFromForm(f: FormData, uuid: () => string, now: Date): OfflineBatch | null {
  const entries = f
    .getAll("equipmentId")
    .map(String)
    .map((id) => ({
      equipmentId: id,
      temperature: String(f.get(`t:${id}`) ?? "").trim(),
      correctiveAction: String(f.get(`a:${id}`) ?? "").trim(),
      comment: String(f.get(`c:${id}`) ?? "").trim(),
      clientRef: uuid(),
    }))
    .filter((e) => e.temperature !== "");
  if (!entries.length) return null;
  return { id: uuid(), establishmentId: String(f.get("establishmentId") ?? ""), readAt: now.toISOString(), entries };
}

export const pendingCount = (q: OfflineBatch[], establishmentId?: string) =>
  q.filter((b) => !establishmentId || b.establishmentId === establishmentId).reduce((n, b) => n + b.entries.length, 0);

/**
 * Faute de frappe (« 999 », « 35O ») : même limite que le serveur (−60 à 300 °C, `parseTemperature`). Vérifié avant de garder
 * une tournée sans réseau, sinon elle n'était refusée qu'au retour du réseau, une fois l'équipe partie.
 */
export function impossibleTemperature(raw: string): boolean {
  const v = typedNumber(raw, "");
  if (!/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(v)) return true;
  const n = Number(v);
  return n < -60 || n > 300;
}

/**
 * Au dixième, comme `parseTemperature` et `parsePercent` : le serveur juge la valeur qu'il garde. « 4,04 » (gardé 4,0) réclamait
 * une action corrective, et « 9,96 » (gardé 10,0) s'annonçait sous 10 °C avant d'être refusé (tour 204). Deux décimales au plus
 * en entrée : le calcul se fait en centièmes entiers.
 */
function auDixieme(n: number): number {
  const centiemes = Math.round(Math.abs(n) * 100);
  const v = Math.round(centiemes / 10) / 10;
  return n < 0 && v > 0 ? -v : v;
}

/**
 * Température en cours de frappe, pour l'aide à l'écran seulement (le serveur recalcule la conformité en Decimal) : l'unité
 * tapée est acceptée comme au serveur (« 190 °C »). NaN si la valeur est illisible ou impossible : l'écran le dit au lieu de
 * réclamer une action corrective pour une faute de frappe (tour 20).
 */
export function temperatureTapee(raw: string): number {
  const v = raw.trim().replace(/\s*°\s*C?$/i, "");
  return impossibleTemperature(v) ? NaN : auDixieme(Number(typedNumber(v, "")));
}

/** Même règle pour un taux (« 26 % ») : NaN s'il est illisible ou au-dessus de 100. */
export function tauxTape(raw: string): number {
  const v = chiffresLatins(raw.trim()).replace(/\s*%$/, "").replace(",", ".");
  return /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100 ? auDixieme(Number(v)) : NaN;
}
