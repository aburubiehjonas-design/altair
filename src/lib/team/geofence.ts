/**
 * Zone de pointage (géorepérage) : le salarié pointe depuis son téléphone seulement s'il se trouve dans le cercle
 * défini autour de l'établissement. Règles pures, sans base de données. Aucune coordonnée du salarié n'est conservée :
 * seule la distance arrondie au mètre et la précision annoncée par le téléphone sont gardées avec le pointage.
 * (Calcul de distance, pas un montant : les nombres flottants sont permis ici.)
 */

export type GeoPoint = { lat: number; lng: number };
export type GeoPosition = GeoPoint & { accuracy: number };
export type GeoZone = GeoPoint & { radiusM: number };

/** Rayon accepté pour une zone : 30 m (un restaurant et son trottoir) à 2 km (grand site). */
export const GEOFENCE_MIN_RADIUS_M = 30;
export const GEOFENCE_MAX_RADIUS_M = 2000;
export const GEOFENCE_DEFAULT_RADIUS_M = 150;
/** Au-delà de cette imprécision (GPS coupé, position par antenne), la position ne prouve rien : pointage refusé. */
export const GEOFENCE_MAX_ACCURACY_M = 500;
/** Part de l'imprécision du téléphone accordée en plus du rayon (une position à ±40 m au bord de la zone reste acceptée). */
const ACCURACY_ALLOWANCE_CAP_M = 100;

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function validLatLng(p: { lat: number; lng: number }): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    !(p.lat === 0 && p.lng === 0)
  );
}

/** Distance à vol d'oiseau en mètres (formule de haversine), arrondie au mètre. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.lat - a.lat),
    dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h))));
}

export type GeofenceVerdict =
  | { ok: true; distanceM: number; accuracyM: number }
  | {
      ok: false;
      reason: "no_position" | "imprecise" | "outside";
      distanceM: number | null;
      accuracyM: number | null;
      message: string;
    };

/** Le téléphone est-il dans la zone ? Sans position, ou avec une position trop imprécise, la réponse est non. */
export function checkGeofence(zone: GeoZone, pos: GeoPosition | null): GeofenceVerdict {
  if (!pos || !validLatLng(pos) || !Number.isFinite(pos.accuracy) || pos.accuracy < 0) {
    return {
      ok: false,
      reason: "no_position",
      distanceM: null,
      accuracyM: null,
      message:
        "Position introuvable : autorisez la localisation pour ALTAIR dans les réglages du téléphone. Déjà fait ? Rapprochez-vous de l'entrée et réessayez, ou pointez sur la borne.",
    };
  }
  const accuracyM = Math.round(pos.accuracy);
  const distanceM = distanceMeters(zone, pos);
  if (accuracyM > GEOFENCE_MAX_ACCURACY_M) {
    return {
      ok: false,
      reason: "imprecise",
      distanceM,
      accuracyM,
      message: `Position trop imprécise (± ${accuracyM} m) : activez le GPS (localisation précise) puis réessayez, ou pointez sur la borne.`,
    };
  }
  if (distanceM > zone.radiusM + Math.min(accuracyM, ACCURACY_ALLOWANCE_CAP_M)) {
    return {
      ok: false,
      reason: "outside",
      distanceM,
      accuracyM,
      message: `Vous êtes à ${formatDistance(distanceM)} de l'établissement : le pointage par téléphone se fait sur place (zone de ${zone.radiusM} m).`,
    };
  }
  return { ok: true, distanceM, accuracyM };
}

/**
 * Pointage sans réseau dans un établissement à zone : sans position, il serait refusé des heures plus tard à l'envoi.
 * On le dit tout de suite, tant que la personne est sur place, au lieu de le garder. null : le pointage peut être gardé.
 */
export function offlinePunchBlocked(zoneRadius: number | null, pos: GeoPosition | null): string | null {
  return zoneRadius !== null && !pos
    ? "votre position est introuvable, le pointage n'est donc pas enregistré : autorisez la localisation pour ALTAIR dans les réglages du téléphone. Déjà fait ? Rapprochez-vous de l'entrée et réessayez, ou pointez sur la borne."
    : null;
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${m} m` : `${(Math.round(m / 100) / 10).toString().replace(".", ",")} km`;
}

/** Lecture d'une coordonnée saisie (virgule ou point décimal) ; null si absente ou invalide. */
export function parseCoordinate(raw: unknown, kind: "lat" | "lng"): number | null {
  const s = String(raw ?? "")
    .trim()
    .replace(",", ".");
  if (!/^-?\d{1,3}(\.\d{1,8})?$/.test(s)) return null;
  const v = Number(s);
  return Math.abs(v) <= (kind === "lat" ? 90 : 180) ? v : null;
}
