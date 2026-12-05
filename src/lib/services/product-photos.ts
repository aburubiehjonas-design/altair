import { isPhotoWord, photoQuery } from "@/lib/purchasing/product-images";

/**
 * Vraie photo d'un produit (v0.203, demande du porteur : « image des vrais produits pas logo ») : la photo principale de
 * l'article Wikipédia (français) du mot reconnu dans le nom du produit, servie par ALTAIR et gardée en mémoire.
 * Seul le mot reconnu (« tomate », « carpaccio ») part vers Wikipédia, jamais le nom du produit ni une donnée du restaurant.
 * Seules les photos du domaine public, CC0, CC BY ou CC BY-SA sont gardées, avec leur auteur et leur licence (page
 * `/produits/credits`, liée sous le catalogue). Sans réponse : l'illustration livrée avec ALTAIR. Accès non vérifié depuis la production (INTEGRATION_REGISTRY, wikipedia_photos).
 */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export interface PhotoCredit { author: string; license: string; licenseUrl: string | null; file: string }
export interface ProductPhoto { data: Uint8Array; mime: string; source: string; credit: PhotoCredit }

const API = "https://fr.wikipedia.org/w/api.php";
const UA = "ALTAIR/0.203 (logiciel de gestion de restaurant ; photos de produits)";
const MAX_BYTES = 400 * 1024;
const MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const OK_TTL = 7 * 24 * 3600_000;
const MISS_TTL = 3600_000;
const cache = new Map<string, { at: number; photo: ProductPhoto | null }>();

/** Photo principale de l'article trouvé pour ce mot (adresse et nom du fichier), null sinon (seul upload.wikimedia.org est accepté). */
export function parsePageImage(json: unknown): { src: string; file: string } | null {
  const pages = (json as { query?: { pages?: { index?: number; pageimage?: unknown; thumbnail?: { source?: unknown } }[] } })?.query?.pages;
  if (!Array.isArray(pages) || !pages.length) return null;
  const best = [...pages].sort((a, b) => (a.index ?? 99) - (b.index ?? 99))[0];
  const src = best?.thumbnail?.source, file = best?.pageimage;
  if (typeof src !== "string" || typeof file !== "string" || !file) return null;
  try { const u = new URL(src); return u.protocol === "https:" && u.hostname === "upload.wikimedia.org" ? { src: u.toString(), file } : null; } catch { return null; }
}

/** Licences acceptées : domaine public, CC0, CC BY et CC BY-SA (toujours affichées avec l'auteur sur la page des crédits). */
const FREE_LICENSE = /^(public domain|domaine public|pd\b|cc0|cc[ -]by(-sa)?[ -]\d)/i;
const stripHtml = (v: string) => v.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

/** Auteur et licence du fichier (métadonnées Wikimedia Commons), null si la licence n'est pas libre ou inconnue. */
export function parseCredit(json: unknown, file: string): PhotoCredit | null {
  const meta = (json as { query?: { pages?: { imageinfo?: { extmetadata?: Record<string, { value?: unknown }> }[] }[] } })?.query?.pages?.[0]?.imageinfo?.[0]?.extmetadata;
  const val = (k: string) => (typeof meta?.[k]?.value === "string" ? stripHtml(meta[k]!.value as string) : "");
  const license = val("LicenseShortName");
  if (!license || !FREE_LICENSE.test(license)) return null;
  const url = val("LicenseUrl");
  return { author: val("Artist").slice(0, 160) || "Auteur non indiqué", license, licenseUrl: /^https?:\/\//.test(url) ? url : null, file };
}

export async function findProductPhoto(word: string, fetcher: Fetcher = fetch, now = Date.now()): Promise<ProductPhoto | null> {
  if (!isPhotoWord(word)) return null;
  const hit = cache.get(word);
  if (hit && now - hit.at < (hit.photo ? OK_TTL : MISS_TTL)) return hit.photo;
  let photo: ProductPhoto | null = null;
  try {
    const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", generator: "search", gsrsearch: photoQuery(word), gsrlimit: "1", gsrnamespace: "0", prop: "pageimages", piprop: "thumbnail|name", pithumbsize: "320", redirects: "1" });
    const r = await fetcher(`${API}?${q}`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    const page = r.ok ? parsePageImage(await r.json()) : null;
    const m = page ? await fetcher(`${API}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", titles: `Fichier:${page.file}`, prop: "imageinfo", iiprop: "extmetadata", iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl" })}`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(4000) }) : null;
    const credit = page && m?.ok ? parseCredit(await m.json(), page.file) : null;
    if (page && credit) {
      const src = page.src;
      const img = await fetcher(src, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(4000) });
      const mime = (img.headers.get("content-type") ?? "").split(";")[0]!.trim();
      if (img.ok && MIMES.has(mime)) {
        const data = new Uint8Array(await img.arrayBuffer());
        if (data.byteLength > 0 && data.byteLength <= MAX_BYTES) photo = { data, mime, source: src, credit };
      }
    }
  } catch { photo = null; }
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  cache.set(word, { at: now, photo });
  return photo;
}

/** Photos actuellement servies, avec auteur et licence (page des crédits). */
export function photoCredits(): { word: string; credit: PhotoCredit }[] {
  return [...cache].flatMap(([word, v]) => (v.photo ? [{ word, credit: v.photo.credit }] : [])).sort((a, b) => a.word.localeCompare(b.word, "fr"));
}

/** Pour les tests. */
export function clearProductPhotoCache() { cache.clear(); }
