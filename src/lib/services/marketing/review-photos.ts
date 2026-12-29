/**
 * Photos jointes par les clients à leurs avis Google (v0.916) : lues chez Google par le serveur, jamais copiées dans ALTAIR.
 * Le navigateur ne contacte pas Google (politique d'images « 'self' ») ; seules les adresses d'images de Google sont suivies.
 */
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { isGooglePhotoUrl } from "@/lib/google/business";
import { getReview } from "@/lib/services/marketing/reputation-lecture";
import { sniffMime } from "@/lib/services/team/employee-commun";

const MAX_BYTES = 3 * 1024 * 1024;
export type PhotoFetcher = (url: string) => Promise<Response>;
const defaultPhotoFetcher: PhotoFetcher = (url) => {
  if (process.env.VITEST) throw new Error("Appel réseau vers Google interdit pendant les tests.");
  return fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000), cache: "no-store" });
};

/** Une photo d'un avis, ou null (absente, retirée chez Google, trop lourde, pas une image). Droits de l'avis vérifiés. */
export async function readReviewPhoto(
  ctx: AccessContext,
  reviewId: string,
  index: number,
  dbx: DB = defaultDb,
  f: PhotoFetcher = defaultPhotoFetcher,
): Promise<{ data: Uint8Array<ArrayBuffer>; mime: string } | null> {
  assertPermission(ctx, "reviews.view");
  const { review } = await getReview(ctx, reviewId, dbx);
  const p = Number.isInteger(index) ? review.photos?.[index] : undefined;
  if (!p || !isGooglePhotoUrl(p.url)) return null;
  try {
    const r = await f(p.url);
    if (!r.ok || !r.body || Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const data = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      data.set(c, at);
      at += c.length;
    }
    const mime = sniffMime(data);
    return mime && ["image/jpeg", "image/png", "image/webp"].includes(mime) ? { data, mime } : null;
  } catch {
    return null;
  }
}
