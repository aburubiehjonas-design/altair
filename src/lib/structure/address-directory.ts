/**
 * Suggestions d'adresses et de communes françaises pendant la saisie (fiche salarié, v0.211).
 * Source : service de géocodage de la Géoplateforme de l'IGN (data.geopf.fr/geocodage/search), qui a repris l'API Adresse
 * de la Base Adresse Nationale (api-adresse.data.gouv.fr redirige vers lui depuis mi-2025). Gratuit, sans clé ni compte,
 * limité à 50 requêtes par seconde et par adresse IP. Voir INTEGRATION_REGISTRY.md, « adresse_ban ».
 * Seul le texte tapé est envoyé (jamais le nom ni une autre donnée du salarié). Rien n'est enregistré par la recherche :
 * la personne choisit une suggestion, ALTAIR remplit les champs, la saisie à la main reste toujours possible.
 */
import { appelExterne } from "@/lib/http/appel-externe";

export const GEOCODE_URL = "https://data.geopf.fr/geocodage/search";

export type AddressFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type AddressKind = "address" | "municipality";

export interface AddressSuggestion {
  /** Libellé complet affiché (« 8 Boulevard du Port 80000 Amiens »). */
  label: string;
  /** Numéro et voie, sans code postal ni commune (null pour une commune ou un lieu-dit sans voie). */
  street: string | null;
  postalCode: string | null;
  city: string | null;
  /** Code INSEE de la commune. */
  inseeCode: string | null;
  /** Code du département (75, 2A, 971…), lu dans le contexte ou déduit du code INSEE. */
  department: string | null;
  departmentName: string | null;
}

export class AddressDirectoryError extends Error {}

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Département depuis le code INSEE de la commune : 2 caractères, 3 pour l'outre-mer (97x, 98x). */
export function departmentFromInsee(code: string | null): string | null {
  if (!code || !/^(\d{5}|2[AB]\d{3})$/i.test(code)) return null;
  return /^9[78]/.test(code) ? code.slice(0, 3) : code.slice(0, 2).toUpperCase();
}

/** Lit la réponse GeoJSON (features[].properties : label, name, housenumber, street, postcode, city, citycode, context, type). */
export function parseAddressResponse(json: unknown, kind: AddressKind): AddressSuggestion[] {
  const out: AddressSuggestion[] = [];
  const seen = new Set<string>();
  for (const f of arr(obj(json)?.features)) {
    const p = obj(obj(f)?.properties);
    if (!p) continue;
    const type = str(p.type);
    const city = str(p.city);
    const postalCode = str(p.postcode);
    const inseeCode = str(p.citycode);
    if (!city) continue;
    // « context » vaut « 75, Paris, Île-de-France » ou « 80, Somme, Hauts-de-France » : numéro puis nom du département.
    const ctx = (str(p.context) ?? "").split(",").map((x) => x.trim());
    const ctxDep = ctx[0] && /^(\d{2,3}|2[AB])$/i.test(ctx[0]) ? ctx[0].toUpperCase() : null;
    const department = ctxDep ?? departmentFromInsee(inseeCode);
    const departmentName = ctxDep && ctx[1] ? ctx[1] : null;
    let street: string | null = null;
    if (kind === "address" && type !== "municipality") {
      street = str(p.name) ?? ([str(p.housenumber), str(p.street)].filter(Boolean).join(" ") || null);
      if (street && street === city) street = null;
    }
    const label =
      kind === "municipality"
        ? `${city}${department ? ` (${department})` : ""}`
        : (str(p.label) ?? [street, [postalCode, city].filter(Boolean).join(" ")].filter(Boolean).join(" "));
    const key = kind === "municipality" ? `${inseeCode ?? city}` : label;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, street, postalCode, city, inseeCode, department, departmentName });
  }
  return out;
}

const defaultFetcher: AddressFetcher = async (url) => {
  const r = await appelExterne(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
    cache: "no-store",
  });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

/** Cherche des adresses (ou des communes) correspondant au texte tapé. Moins de 3 lettres ou chiffres : aucune recherche. */
export async function searchAddresses(
  raw: string,
  kind: AddressKind = "address",
  fetcher: AddressFetcher = defaultFetcher,
): Promise<AddressSuggestion[]> {
  const q = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  if (q.replace(/[^\p{L}\p{N}]/gu, "").length < 3) return [];
  const params = new URLSearchParams({ q, index: "address", autocomplete: "1", limit: "6" });
  if (kind === "municipality") params.set("type", "municipality");
  let res: Awaited<ReturnType<AddressFetcher>>;
  try {
    res = await fetcher(`${GEOCODE_URL}?${params.toString()}`);
  } catch {
    throw new AddressDirectoryError("Suggestions indisponibles pour le moment : saisissez à la main.");
  }
  if (res.status === 429)
    throw new AddressDirectoryError(
      "Service des adresses très sollicité : réessayez dans un instant ou saisissez à la main.",
    );
  if (!res.ok)
    throw new AddressDirectoryError(`Service des adresses indisponible (code ${res.status}) : saisissez à la main.`);
  try {
    return parseAddressResponse(await res.json(), kind);
  } catch {
    throw new AddressDirectoryError("Réponse illisible du service des adresses : saisissez à la main.");
  }
}

/** « 12 rue de la Paix, 75002 Paris » : voie puis code postal et ville, pour un champ d'adresse sur une ligne. */
export function oneLineAddress(r: Pick<AddressSuggestion, "label" | "street" | "postalCode" | "city">): string {
  const town = [r.postalCode, r.city].filter(Boolean).join(" ");
  if (!r.street) return town || r.label;
  return town ? `${r.street}, ${town}` : r.street;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  department: string | null;
  label: string | null;
}

/** Position d'une adresse (première réponse, score d'au moins 0,4) : features[0].geometry.coordinates = [longitude, latitude]. */
export function parseGeocodePoint(json: unknown): GeoPoint | null {
  const f = obj(arr(obj(json)?.features)[0]);
  const p = obj(f?.properties);
  const c = arr(obj(f?.geometry)?.coordinates);
  const lng = typeof c[0] === "number" ? c[0] : NaN,
    lat = typeof c[1] === "number" ? c[1] : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const score = typeof p?.score === "number" ? p.score : 1;
  if (score < 0.4) return null;
  const ctx = (str(p?.context) ?? "").split(",").map((x) => x.trim());
  const department =
    ctx[0] && /^(\d{2,3}|2[AB])$/i.test(ctx[0]) ? ctx[0].toUpperCase() : departmentFromInsee(str(p?.citycode));
  return { lat, lng, department, label: str(p?.label) };
}

/** Géocode une adresse complète (planificateur, météo du planning v0.446). null si introuvable ; lève si le service ne répond pas. */
export async function geocodeAddress(raw: string, fetcher: AddressFetcher = defaultFetcher): Promise<GeoPoint | null> {
  const q = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  if (q.replace(/[^\p{L}\p{N}]/gu, "").length < 3) return null;
  const params = new URLSearchParams({ q, index: "address", limit: "1" });
  const res = await fetcher(`${GEOCODE_URL}?${params.toString()}`);
  // Adresse que le service refuse de lire : introuvable, comme une réponse vide. Elle bloquait celles d'après (C12-081).
  if (res.status === 400) return null;
  if (!res.ok) throw new AddressDirectoryError(`Service des adresses : code ${res.status}`);
  return parseGeocodePoint(await res.json());
}
