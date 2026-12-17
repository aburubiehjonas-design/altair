import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.mock("server-only", () => ({}));
import { db, pool, schema } from "@/lib/db/pool";
import { resetTestDatabase } from "./helpers";

const { cutoutPendingPhotos, cutoutStats, productPhotoStore, resetCutout } =
  await import("@/lib/services/purchasing/product-photo-store");
const credit = { author: "Auteur exemple", license: "CC BY-SA 4.0", licenseUrl: null, file: "Exemple.jpg" };
const photo = (n: number, source = `https://upload.wikimedia.org/exemple-${n}.jpg`) => ({
  data: new Uint8Array([n, n, n]),
  mime: "image/jpeg",
  source,
  credit,
});

beforeAll(async () => {
  await resetTestDatabase();
  await db.delete(schema.productPhotos);
});
afterAll(async () => {
  await pool.end();
});

describe("photos de produits détourées (v0.239)", () => {
  it("détoure par lots, sert la photo détourée, garde l'originale si le produit est mal reconnu, et garde le détourage si la même photo revient", async () => {
    await productPhotoStore.put("tomate", photo(1), Date.now());
    await productPhotoStore.put("ail", photo(2), Date.now());
    await productPhotoStore.put("truffe", null, Date.now()); // pas de photo libre : rien à détourer
    expect(await cutoutStats()).toEqual({ total: 2, done: 0, kept: 0, left: 2 });
    const cut = vi.fn(async (b: Uint8Array) => (b[0] === 1 ? new Uint8Array([9, 9]) : null));
    expect(await cutoutPendingPhotos(cut)).toEqual({ done: 1, kept: 1, failed: 0 });
    expect(await cutoutStats()).toEqual({ total: 2, done: 1, kept: 1, left: 0 });
    const t = await productPhotoStore.get("tomate");
    expect([t!.photo!.mime, [...t!.photo!.data]]).toEqual(["image/png", [9, 9]]);
    expect((await productPhotoStore.get("ail"))!.photo!.mime).toBe("image/jpeg");
    // Rien à refaire au second passage.
    expect(await cutoutPendingPhotos(cut)).toEqual({ done: 0, kept: 0, failed: 0 });
    expect(cut).toHaveBeenCalledTimes(2);
    // Même photo retrouvée sur Wikipédia (30 jours plus tard) : détourage gardé ; autre photo : à refaire.
    await productPhotoStore.put("tomate", photo(1), Date.now());
    expect((await productPhotoStore.get("tomate"))!.photo!.mime).toBe("image/png");
    await productPhotoStore.put("tomate", photo(3, "https://upload.wikimedia.org/autre.jpg"), Date.now());
    expect((await productPhotoStore.get("tomate"))!.photo!.mime).toBe("image/jpeg");
    expect((await cutoutStats()).left).toBe(1);
    // Erreurs du modèle : arrêt après trois échecs, rien d'écrit.
    const broken = vi.fn(async () => {
      throw new Error("modèle");
    });
    await productPhotoStore.put("carotte", photo(4), Date.now());
    await productPhotoStore.put("poireau", photo(5), Date.now());
    await productPhotoStore.put("radis", photo(6), Date.now());
    expect((await cutoutPendingPhotos(broken)).failed).toBe(3);
    expect((await cutoutStats()).left).toBe(4);
    await resetCutout("ail");
    const [ail] = await db.select().from(schema.productPhotos).where(eq(schema.productPhotos.word, "ail"));
    expect([ail!.cutout, ail!.cutoutAt]).toEqual([null, null]);
  });
});
