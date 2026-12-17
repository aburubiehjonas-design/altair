import "server-only";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { forgetProductPhoto, type PhotoCredit, type PhotoStore } from "@/lib/services/purchasing/product-photos";

/**
 * Photos de produits gardées en base (v0.232) : table commune à tous les restaurants, sans donnée de restaurant
 * (seul le mot reconnu, la photo libre, son auteur et sa licence).
 */
export const productPhotoStore: PhotoStore = {
  async get(word) {
    const [r] = await db.select().from(schema.productPhotos).where(eq(schema.productPhotos.word, word));
    if (!r) return null;
    // Photo détourée (v0.239) servie à la place de l'originale.
    const photo =
      r.data && r.mime && r.source && r.credit
        ? r.cutout
          ? { data: new Uint8Array(r.cutout), mime: "image/png", source: r.source, credit: r.credit }
          : { data: new Uint8Array(r.data), mime: r.mime, source: r.source, credit: r.credit }
        : null;
    return { at: r.fetchedAt.getTime(), photo };
  },
  async put(word, photo, at) {
    const row = {
      word,
      data: photo ? Buffer.from(photo.data) : null,
      mime: photo?.mime ?? null,
      source: photo?.source ?? null,
      credit: photo?.credit ?? null,
      fetchedAt: new Date(at),
    };
    // Même photo retrouvée (même fichier Commons) : son détourage est gardé ; autre photo : à détourer de nouveau.
    const P = schema.productPhotos;
    const keep = sql`${P.source} IS NOT DISTINCT FROM excluded.source`;
    await db
      .insert(P)
      .values(row)
      .onConflictDoUpdate({
        target: P.word,
        set: {
          data: row.data,
          mime: row.mime,
          source: row.source,
          credit: row.credit,
          fetchedAt: row.fetchedAt,
          cutout: sql`CASE WHEN ${keep} THEN ${P.cutout} ELSE NULL END`,
          cutoutAt: sql`CASE WHEN ${keep} THEN ${P.cutoutAt} ELSE NULL END`,
        },
      });
  },
};

/** Auteur et licence de chaque photo gardée (page des crédits). */
export async function storedPhotoCredits(): Promise<{ word: string; credit: PhotoCredit }[]> {
  const rows = await db
    .select({ word: schema.productPhotos.word, credit: schema.productPhotos.credit })
    .from(schema.productPhotos)
    .where(isNotNull(schema.productPhotos.data));
  return rows
    .flatMap((r) => (r.credit ? [{ word: r.word, credit: r.credit }] : []))
    .sort((a, b) => a.word.localeCompare(b.word, "fr"));
}

/** Photos gardées : total, détourées, gardées telles quelles (détourage raté), restant à faire (v0.239). */
export async function cutoutStats() {
  const P = schema.productPhotos;
  const [r] = await db
    .select({
      total: count(),
      done: sql<number>`count(*) filter (where ${P.cutout} is not null)`.mapWith(Number),
      kept: sql<number>`count(*) filter (where ${P.cutoutAt} is not null and ${P.cutout} is null)`.mapWith(Number),
    })
    .from(P)
    .where(isNotNull(P.data));
  const total = r?.total ?? 0,
    done = r?.done ?? 0,
    kept = r?.kept ?? 0;
  return { total, done, kept, left: total - done - kept };
}

/**
 * Détoure les photos pas encore traitées, une par une, pendant au plus `budgetMs` (le serveur reste disponible) ;
 * `cut` retire le fond (null = photo gardée telle quelle). Rien n'est envoyé hors du serveur.
 */
export async function cutoutPendingPhotos(
  cut: (bytes: Uint8Array) => Promise<Uint8Array | null>,
  budgetMs = 45_000,
  now = () => Date.now(),
) {
  const P = schema.productPhotos;
  const start = now();
  let done = 0,
    kept = 0,
    failed = 0;
  const rows = await db
    .select({ word: P.word, data: P.data })
    .from(P)
    .where(and(isNotNull(P.data), isNull(P.cutoutAt)))
    .orderBy(asc(P.word))
    .limit(500);
  for (const r of rows) {
    if (now() - start > budgetMs) break;
    let out: Uint8Array | null = null;
    try {
      out = await cut(new Uint8Array(r.data!));
    } catch (e) {
      console.error("[photos] détourage", r.word, e);
      failed++;
      if (failed >= 3) break;
      continue;
    }
    await db
      .update(P)
      .set({ cutout: out ? Buffer.from(out) : null, cutoutAt: new Date() })
      .where(eq(P.word, r.word));
    forgetProductPhoto(r.word);
    if (out) done++;
    else kept++;
  }
  return { done, kept, failed };
}

/** Annule le détourage d'une photo : l'originale est de nouveau servie (et pourra être détourée à nouveau). */
export async function resetCutout(word: string) {
  await db
    .update(schema.productPhotos)
    .set({ cutout: null, cutoutAt: null })
    .where(eq(schema.productPhotos.word, word));
  forgetProductPhoto(word);
}
