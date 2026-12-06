import "server-only";
import { eq, isNotNull } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import type { PhotoCredit, PhotoStore } from "./product-photos";

/**
 * Photos de produits gardées en base (v0.232) : table commune à tous les restaurants, sans donnée de restaurant
 * (seul le mot reconnu, la photo libre, son auteur et sa licence).
 */
export const productPhotoStore: PhotoStore = {
  async get(word) {
    const [r] = await db.select().from(schema.productPhotos).where(eq(schema.productPhotos.word, word));
    if (!r) return null;
    const photo = r.data && r.mime && r.source && r.credit ? { data: new Uint8Array(r.data), mime: r.mime, source: r.source, credit: r.credit } : null;
    return { at: r.fetchedAt.getTime(), photo };
  },
  async put(word, photo, at) {
    const row = { word, data: photo ? Buffer.from(photo.data) : null, mime: photo?.mime ?? null, source: photo?.source ?? null, credit: photo?.credit ?? null, fetchedAt: new Date(at) };
    await db.insert(schema.productPhotos).values(row).onConflictDoUpdate({ target: schema.productPhotos.word, set: { data: row.data, mime: row.mime, source: row.source, credit: row.credit, fetchedAt: row.fetchedAt } });
  },
};

/** Auteur et licence de chaque photo gardée (page des crédits). */
export async function storedPhotoCredits(): Promise<{ word: string; credit: PhotoCredit }[]> {
  const rows = await db.select({ word: schema.productPhotos.word, credit: schema.productPhotos.credit }).from(schema.productPhotos)
    .where(isNotNull(schema.productPhotos.data));
  return rows.flatMap((r) => (r.credit ? [{ word: r.word, credit: r.credit }] : [])).sort((a, b) => a.word.localeCompare(b.word, "fr"));
}
