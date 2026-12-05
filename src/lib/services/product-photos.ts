import { isPhotoWord, photoQuery } from "@/lib/purchasing/product-images";

/**
 * Vraie photo d'un produit (v0.197, demande du porteur : « image des vrais produits pas logo ») : la photo principale de
 * l'article Wikipédia (français) du mot reconnu dans le nom du produit, servie par ALTAIR et gardée en mémoire.
 * Seul le mot reconnu (« tomate », « carpaccio ») part vers Wikipédia, jamais le nom du produit ni une donnée du restaurant.
 * Sans réponse : l'illustration livrée avec ALTAIR. Accès non vérifié depuis la production (INTEGRATION_REGISTRY, wikipedia_photos).
 */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export interface ProductPhoto { data: Uint8Array; mime: string; source: string }

const API = "https://fr.wikipedia.org/w/api.php";
const UA = "ALTAIR/0.197 (logiciel de gestion de restaurant ; photos de produits)";
const MAX_BYTES = 400 * 1024;
const MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const OK_TTL = 7 * 24 * 3600_000;
const MISS_TTL = 3600_000;
const cache = new Map<string, { at: number; photo: ProductPhoto | null }>();

/** Adresse de la photo principale de l'article trouvé pour ce mot, null sinon (seul upload.wikimedia.org est accepté). */
export function parsePageImage(json: unknown): string | null {
  const pages = (json as { query?: { pages?: { index?: number; thumbnail?: { source?: unknown } }[] } })?.query?.pages;
  if (!Array.isArray(pages) || !pages.length) return null;
  const best = [...pages].sort((a, b) => (a.index ?? 99) - (b.index ?? 99))[0];
  const src = best?.thumbnail?.source;
  if (typeof src !== "string") return null;
  try { const u = new URL(src); return u.protocol === "https:" && u.hostname === "upload.wikimedia.org" ? u.toString() : null; } catch { return null; }
}

export async function findProductPhoto(word: string, fetcher: Fetcher = fetch, now = Date.now()): Promise<ProductPhoto | null> {
  if (!isPhotoWord(word)) return null;
  const hit = cache.get(word);
  if (hit && now - hit.at < (hit.photo ? OK_TTL : MISS_TTL)) return hit.photo;
  let photo: ProductPhoto | null = null;
  try {
    const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", generator: "search", gsrsearch: photoQuery(word), gsrlimit: "1", gsrnamespace: "0", prop: "pageimages", piprop: "thumbnail", pithumbsize: "320", redirects: "1" });
    const r = await fetcher(`${API}?${q}`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    const src = r.ok ? parsePageImage(await r.json()) : null;
    if (src) {
      const img = await fetcher(src, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(4000) });
      const mime = (img.headers.get("content-type") ?? "").split(";")[0]!.trim();
      if (img.ok && MIMES.has(mime)) {
        const data = new Uint8Array(await img.arrayBuffer());
        if (data.byteLength > 0 && data.byteLength <= MAX_BYTES) photo = { data, mime, source: src };
      }
    }
  } catch { photo = null; }
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  cache.set(word, { at: now, photo });
  return photo;
}

/** Pour les tests. */
export function clearProductPhotoCache() { cache.clear(); }
