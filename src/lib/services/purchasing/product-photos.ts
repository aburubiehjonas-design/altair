import { appelExterne } from "@/lib/http/appel-externe";
import { cacheOubliable, oublierPartout } from "@/lib/cache/oubli-partage";
import { isPhotoWord, photoQuery } from "@/lib/purchasing/product-images";
import { logged } from "@/lib/fallback";

/**
 * Vraie photo d'un produit (v0.203, demande du porteur : « image des vrais produits pas logo ») : la photo principale de
 * l'article Wikipédia (français) du mot reconnu dans le nom du produit, servie par ALTAIR et gardée en base (v0.232).
 * Seul le mot reconnu (« tomate », « carpaccio ») part vers Wikipédia, jamais le nom du produit ni une donnée du restaurant.
 * Seules les photos du domaine public, CC0, CC BY ou CC BY-SA sont gardées, avec leur auteur et leur licence (page
 * `/produits/credits`, liée sous le catalogue). Sans réponse : l'illustration livrée avec ALTAIR. Accès non vérifié depuis la production (INTEGRATION_REGISTRY, wikipedia_photos).
 */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export interface PhotoCredit {
  author: string;
  license: string;
  licenseUrl: string | null;
  file: string;
}
export interface ProductPhoto {
  data: Uint8Array;
  mime: string;
  source: string;
  credit: PhotoCredit;
}

const API = "https://fr.wikipedia.org/w/api.php";
const UA = "ALTAIR/0.203 (logiciel de gestion de restaurant ; photos de produits)";
const MAX_BYTES = 400 * 1024;
const MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const OK_TTL = 30 * 24 * 3600_000;
/** Aucune photo libre trouvée : nouvel essai après un jour (gardé en base, pas de nouvelle recherche à chaque mise en ligne). */
const MISS_TTL = 24 * 3600_000;
/** Wikipédia injoignable : nouvel essai après une heure, sans rien écrire en base. */
const RETRY_AFTER_ERROR = 3600_000;
const cache = new Map<string, { at: number; photo: ProductPhoto | null }>();

/** Photo principale de l'article trouvé pour ce mot (adresse et nom du fichier), null sinon (seul upload.wikimedia.org est accepté). */
export function parsePageImage(json: unknown): { src: string; file: string } | null {
  const pages = (
    json as { query?: { pages?: { index?: number; pageimage?: unknown; thumbnail?: { source?: unknown } }[] } }
  )?.query?.pages;
  if (!Array.isArray(pages) || !pages.length) return null;
  const best = [...pages].sort((a, b) => (a.index ?? 99) - (b.index ?? 99))[0];
  const src = best?.thumbnail?.source,
    file = best?.pageimage;
  if (typeof src !== "string" || typeof file !== "string" || !file) return null;
  try {
    const u = new URL(src);
    return u.protocol === "https:" && u.hostname === "upload.wikimedia.org" ? { src: u.toString(), file } : null;
  } catch {
    return null;
  }
}

/** Licences acceptées : domaine public, CC0, CC BY et CC BY-SA (toujours affichées avec l'auteur sur la page des crédits). */
const FREE_LICENSE = /^(public domain|domaine public|pd\b|cc0|cc[ -]by(-sa)?[ -]\d)/i;
const stripHtml = (v: string) =>
  v
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** Auteur et licence du fichier (métadonnées Wikimedia Commons), null si la licence n'est pas libre ou inconnue. */
export function parseCredit(json: unknown, file: string): PhotoCredit | null {
  const meta = (
    json as { query?: { pages?: { imageinfo?: { extmetadata?: Record<string, { value?: unknown }> }[] }[] } }
  )?.query?.pages?.[0]?.imageinfo?.[0]?.extmetadata;
  const val = (k: string) => (typeof meta?.[k]?.value === "string" ? stripHtml(meta[k]!.value as string) : "");
  const license = val("LicenseShortName");
  if (!license || !FREE_LICENSE.test(license)) return null;
  const url = val("LicenseUrl");
  return {
    author: val("Artist").slice(0, 160) || "Auteur non indiqué",
    license,
    licenseUrl: /^https?:\/\//.test(url) ? url : null,
    file,
  };
}

/**
 * Mémoire durable des photos (v0.232) : la base, pour qu'une mise en ligne (redémarrage) ne fasse plus tout retélécharger.
 * Absente (tests) : mémoire du serveur seule.
 */
export interface PhotoStore {
  get(word: string): Promise<{ at: number; photo: ProductPhoto | null } | null>;
  put(word: string, photo: ProductPhoto | null, at: number): Promise<void>;
}

/** Même mot demandé plusieurs fois en même temps (catalogue qui s'ouvre) : un seul téléchargement. */
const inflight = new Map<string, Promise<ProductPhoto | null>>();
const fresh = (e: { at: number; photo: ProductPhoto | null }, now: number) =>
  now - e.at < (e.photo ? OK_TTL : MISS_TTL);
function remember(word: string, entry: { at: number; photo: ProductPhoto | null }) {
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  cache.set(word, entry);
}

/** Photo libre de l'article Wikipédia du mot ; null sans photo libre ; lève une erreur si Wikipédia ne répond pas. */
async function fetchFromWikipedia(word: string, fetcher: Fetcher): Promise<ProductPhoto | null> {
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrsearch: photoQuery(word),
    gsrlimit: "1",
    gsrnamespace: "0",
    prop: "pageimages",
    piprop: "thumbnail|name",
    pithumbsize: "320",
    redirects: "1",
  });
  const r = await fetcher(`${API}?${q}`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`Wikipédia ${r.status}`);
  const page = parsePageImage(await r.json());
  if (!page) return null;
  const m = await fetcher(
    `${API}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", titles: `Fichier:${page.file}`, prop: "imageinfo", iiprop: "extmetadata", iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl" })}`,
    { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(4000) },
  );
  if (!m.ok) throw new Error(`Wikimedia ${m.status}`);
  const credit = parseCredit(await m.json(), page.file);
  if (!credit) return null;
  const img = await fetcher(page.src, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(4000) });
  if (!img.ok) throw new Error(`Image ${img.status}`);
  const mime = (img.headers.get("content-type") ?? "").split(";")[0]!.trim();
  if (!MIMES.has(mime)) return null;
  const data = new Uint8Array(await img.arrayBuffer());
  return data.byteLength > 0 && data.byteLength <= MAX_BYTES ? { data, mime, source: page.src, credit } : null;
}

export async function findProductPhoto(
  word: string,
  fetcher: Fetcher = appelExterne,
  now = Date.now(),
  store: PhotoStore | null = null,
): Promise<ProductPhoto | null> {
  if (!isPhotoWord(word)) return null;
  const hit = cache.get(word);
  if (hit && fresh(hit, now)) return hit.photo;
  const pending = inflight.get(word);
  if (pending) return pending;
  const job = (async () => {
    const saved = store ? await store.get(word).catch(logged("product-photos", null)) : null;
    if (saved && fresh(saved, now)) {
      remember(word, saved);
      return saved.photo;
    }
    let photo: ProductPhoto | null;
    try {
      photo = await fetchFromWikipedia(word, fetcher);
    } catch {
      // Wikipédia injoignable : l'ancienne photo gardée en base reste servie ; nouvel essai dans une heure.
      const kept = saved?.photo ?? null;
      remember(word, { at: now - (kept ? OK_TTL : MISS_TTL) + RETRY_AFTER_ERROR, photo: kept });
      return kept;
    }
    remember(word, { at: now, photo });
    if (store) await store.put(word, photo, now).catch((e) => console.error("[photos] enregistrement", e));
    return photo;
  })().finally(() => inflight.delete(word));
  inflight.set(word, job);
  return job;
}

/** Photos actuellement servies, avec auteur et licence (page des crédits). */
export function photoCredits(): { word: string; credit: PhotoCredit }[] {
  return [...cache]
    .flatMap(([word, v]) => (v.photo ? [{ word, credit: v.photo.credit }] : []))
    .sort((a, b) => a.word.localeCompare(b.word, "fr"));
}

cacheOubliable("photos-produits", (word) => (word === null ? cache.clear() : void cache.delete(word)));
/** Photo modifiée en base (détourage, v0.239) : relue au prochain affichage, par toutes les copies du serveur. */
export function forgetProductPhoto(word: string) {
  oublierPartout("photos-produits", word);
}

/** Pour les tests. */
export function clearProductPhotoCache() {
  cache.clear();
  inflight.clear();
}
