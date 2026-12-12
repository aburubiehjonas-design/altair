import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { setItemPhoto } from "@/lib/services/media";
import { PlatformAccessError } from "@/lib/services/platform";
import { addLibraryPhotos, deleteLibraryPhoto, itemDisplayPhotos, listLibrary, readLibraryPhoto } from "@/lib/services/product-photo-library";
import { productImage } from "@/lib/purchasing/product-images";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// Comptes, produits et images fictifs.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
const item = async (orgId: string, name: string) => (await db.insert(schema.purchaseItems).values({ organizationId: orgId, name, unit: "kg", category: "food" }).returning())[0]!.id;

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  A = await makeTenant("Bistrot");
  B = await makeTenant("Brasserie");
});
afterAll(async () => { await pool.end(); });

describe("photothèque ALTAIR des produits (v0.366)", () => {
  it("réservée à l'administration ALTAIR ; aucun doublon (même nom ou même image)", async () => {
    await expect(addLibraryPhotos(A.userId, [{ file: "LOT/legumes/aneth.webp", bytes: testPng(40, 40) }])).rejects.toBeInstanceOf(PlatformAccessError);
    const same = testPng(41, 40);
    const r = await addLibraryPhotos(ADMIN.userId, [
      { file: "LOT/legumes/aneth.webp", bytes: testPng(40, 40) },
      { file: "LOT/legumes/carottes-jaunes.webp", bytes: same },
      { file: "LOT/autre/carotte-jaune.webp", bytes: testPng(42, 40) }, // même nom
      { file: "LOT/autre/radis.webp", bytes: same }, // même image
      { file: "LOT/notes.txt", bytes: new Uint8Array([1, 2]) },
    ]);
    expect(r.added).toEqual(["LOT/legumes/aneth.webp", "LOT/legumes/carottes-jaunes.webp"]);
    expect(r.duplicates.map((d) => d.file)).toEqual(["LOT/autre/carotte-jaune.webp", "LOT/autre/radis.webp"]);
    expect(r.failed).toHaveLength(1);
    expect((await listLibrary(ADMIN.userId)).map((p) => [p.folder, p.name])).toEqual([["legumes", "aneth"], ["legumes", "carottes jaunes"]]);
  });

  it("chaque compte voit la photo sur ses produits de même nom ; la photo du restaurant passe avant", async () => {
    const a1 = await item(A.org.id, "Carotte jaune bio"), a2 = await item(A.org.id, "Aneth botte"), a3 = await item(A.org.id, "Persil");
    const b1 = await item(B.org.id, "Carottes jaunes");
    await setItemPhoto(A.ctx, a2, testPng(50, 50));
    const pa = await itemDisplayPhotos(A.ctx), pb = await itemDisplayPhotos(B.ctx);
    expect(pa.get(a1)).toMatch(/^lib:/);
    expect(pa.get(a2)).not.toMatch(/^lib:/); // photo du restaurant
    expect(pa.has(a3)).toBe(false);
    expect(pb.get(b1)).toBe(pa.get(a1));
    expect(productImage("Carotte jaune bio", null, null, pa.get(a1))).toBe(`/produits/phototheque/${pa.get(a1)!.slice(4)}`);
    expect((await readLibraryPhoto(pa.get(a1)!.slice(4)))!.mime).toBe("image/png");
    // Retirée de la photothèque : le produit revient à la photo automatique.
    expect(await deleteLibraryPhoto(ADMIN.userId, pa.get(a1)!.slice(4))).toBe(true);
    expect((await itemDisplayPhotos(A.ctx, [a1])).has(a1)).toBe(false);
  });
});
