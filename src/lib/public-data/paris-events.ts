/**
 * Événements à proximité (v0.764) : « Que faire à Paris ? » de la Ville de Paris (opendata.paris.fr, jeu
 * `que-faire-a-paris-`, API Explore v2.1, sans clé, licence ODbL : réutilisation commerciale permise, source citée).
 * Relu par un appel réel le 21/12/2026 : 2 114 événements, recherche à 1 km par `within_distance`.
 * Seulement Paris (départements hors 75 : rien, la page le dit). OpenAgenda, qui couvre toute la France, demande une
 * clé de compte : non branché (K-761).
 *
 * Seuls les événements ponctuels (3 jours au plus) sont gardés : une exposition de six mois ne fait pas un jour chargé.
 * Les heures publiées sont ambiguës (fuseau non garanti) : seul le jour est affiché.
 */
export const PARIS_EVENTS_API =
  "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/que-faire-a-paris-/records";
export const PARIS_EVENTS_CREDIT = "Que faire à Paris ?, Ville de Paris (ODbL)";
export const NEARBY_RADIUS_M = 1000;
export const NEARBY_DAYS = 21;
const MAX_SPAN_MS = 3 * 86_400_000;

export function parisEventsUrl(lat: string, lng: string, fromDay: string, toDay: string): string {
  const q = new URLSearchParams({
    where: `within_distance(lat_lon, geom'POINT(${lng} ${lat})', ${NEARBY_RADIUS_M / 1000}km) and date_start >= "${fromDay}" and date_start <= "${toDay}"`,
    select: "id,title,date_start,date_end,address_name,lat_lon,url,qfap_tags,price_type",
    order_by: "date_start",
    limit: "100",
  });
  return `${PARIS_EVENTS_API}?${q.toString()}`;
}

/** Distance en mètres entre deux points (formule de haversine), arrondie au mètre. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const a =
    Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(a)));
}

export interface NearbyEvent {
  eventId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  venue: string | null;
  distanceM: number;
  url: string | null;
  tags: string | null;
  priceType: string | null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Événements ponctuels d'une réponse, à moins de 1 km du point donné ; lignes incomplètes ignorées. */
export function parseParisEvents(json: unknown, lat: number, lng: number): NearbyEvent[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const out: NearbyEvent[] = [];
  for (const r of results as Record<string, unknown>[]) {
    const id = r.id === undefined || r.id === null ? null : String(r.id);
    const title = str(r.title);
    const s = Date.parse(String(r.date_start ?? "")),
      e = Date.parse(String(r.date_end ?? ""));
    const pt = r.lat_lon as { lat?: number; lon?: number } | null;
    if (!id || !title || !Number.isFinite(s) || !Number.isFinite(e) || e < s || e - s > MAX_SPAN_MS) continue;
    if (typeof pt?.lat !== "number" || typeof pt?.lon !== "number") continue;
    const d = distanceM(lat, lng, pt.lat, pt.lon);
    if (d > NEARBY_RADIUS_M) continue;
    const url = str(r.url);
    out.push({
      eventId: id,
      title: title.slice(0, 200),
      startsAt: new Date(s),
      endsAt: new Date(e),
      venue: str(r.address_name)?.slice(0, 120) ?? null,
      distanceM: d,
      url: url && /^https:\/\//.test(url) ? url : null,
      tags: str(r.qfap_tags)?.slice(0, 120) ?? null,
      priceType: str(r.price_type),
    });
  }
  return out;
}
