import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { setItemPhoto } from "@/lib/services/marketing/media";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  LibraryError,
  addLibraryPhotos,
  addLibraryProduct,
  createLibraryFolder,
  deleteLibraryFolder,
  deleteLibraryPhoto,
  deleteLibraryPhotos,
  itemDisplayPhotos,
  listLibrary,
  listLibraryFolders,
  missingLibraryPhotos,
  moveLibraryPhotos,
  readLibraryPhoto,
  renameLibraryFolder,
  updateLibraryPhoto,
} from "@/lib/services/purchasing/product-photo-library";
import { productImage } from "@/lib/purchasing/product-images";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// Comptes, produits et images fictifs.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
const item = async (orgId: string, name: string) =>
  (
    await db
      .insert(schema.purchaseItems)
      .values({ organizationId: orgId, name, unit: "kg", category: "food" })
      .returning()
  )[0]!.id;

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  A = await makeTenant("Bistrot");
  B = await makeTenant("Brasserie");
});
afterAll(async () => {
  await pool.end();
});

describe("photothèque ALTAIR des produits (v0.366)", () => {
  it("réservée à l'administration ALTAIR ; aucun doublon (même nom ou même image)", async () => {
    await expect(
      addLibraryPhotos(A.userId, [{ file: "LOT/legumes/aneth.webp", bytes: testPng(40, 40) }]),
    ).rejects.toBeInstanceOf(PlatformAccessError);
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
    expect((await listLibrary(ADMIN.userId)).map((p) => [p.folder, p.name])).toEqual([
      ["legumes", "aneth"],
      ["legumes", "carottes jaunes"],
    ]);
  });

  it("chaque compte voit la photo sur ses produits de même nom ; la photo du restaurant passe avant", async () => {
    const a1 = await item(A.org.id, "Carotte jaune bio"),
      a2 = await item(A.org.id, "Aneth botte"),
      a3 = await item(A.org.id, "Persil");
    const b1 = await item(B.org.id, "Carottes jaunes");
    await setItemPhoto(A.ctx, a2, testPng(50, 50));
    const pa = await itemDisplayPhotos(A.ctx),
      pb = await itemDisplayPhotos(B.ctx);
    expect(pa.get(a1)).toMatch(/^lib:/);
    expect(pa.get(a2)).not.toMatch(/^lib:/); // photo du restaurant
    expect(pa.has(a3)).toBe(false);
    expect(pb.get(b1)).toBe(pa.get(a1));
    expect(productImage("Carotte jaune bio", null, null, pa.get(a1))).toBe(
      `/produits/phototheque/${pa.get(a1)!.slice(4)}`,
    );
    expect((await readLibraryPhoto(pa.get(a1)!.slice(4)))!.mime).toBe("image/png");
    // Retirée de la photothèque : le produit revient à la photo automatique.
    expect(await deleteLibraryPhoto(ADMIN.userId, pa.get(a1)!.slice(4))).toBe(true);
    expect((await itemDisplayPhotos(A.ctx, [a1])).has(a1)).toBe(false);
  });
});

describe("gestion de la photothèque (v0.440)", () => {
  it("catégories : créer (même vide), renommer, déplacer des photos, supprimer sans perdre les photos", async () => {
    await expect(createLibraryFolder(A.userId, "Boissons")).rejects.toBeInstanceOf(PlatformAccessError);
    const boissons = await createLibraryFolder(ADMIN.userId, "Boissons");
    expect(boissons).toBe("boissons");
    await expect(createLibraryFolder(ADMIN.userId, "boissons")).rejects.toBeInstanceOf(LibraryError);
    await addLibraryPhotos(ADMIN.userId, [
      { file: "LOT/epicerie/sirop-menthe.webp", bytes: testPng(60, 60) },
      { file: "LOT/epicerie/sirop-grenadine.webp", bytes: testPng(61, 60) },
    ]);
    const ids = (await listLibrary(ADMIN.userId)).filter((p) => p.name.startsWith("sirop")).map((p) => p.id);
    expect(await moveLibraryPhotos(ADMIN.userId, ids, boissons)).toBe(2);
    await renameLibraryFolder(ADMIN.userId, boissons, "Boissons sans alcool");
    await createLibraryFolder(ADMIN.userId, "Crèmerie");
    await expect(renameLibraryFolder(ADMIN.userId, boissons, "crémerie")).rejects.toThrow(/existe déjà/);
    await expect(renameLibraryFolder(ADMIN.userId, "inconnue", "Autre")).rejects.toThrow(/introuvable/);
    let folders = await listLibraryFolders(ADMIN.userId);
    expect(folders.find((f) => f.folder === "boissons")).toMatchObject({ label: "Boissons sans alcool", count: 2 });
    expect(await deleteLibraryFolder(ADMIN.userId, boissons, "epicerie")).toBe(2);
    // Page restée ouverte : la catégorie supprimée ne réapparaît pas toute seule (C14-080).
    const gone = /n'existe plus/;
    await expect(moveLibraryPhotos(ADMIN.userId, ids, boissons)).rejects.toThrow(gone);
    await expect(deleteLibraryFolder(ADMIN.userId, "cremerie", boissons)).rejects.toThrow(gone);
    await expect(
      updateLibraryPhoto(ADMIN.userId, ids[0]!, { name: "sirop menthe", aliases: "", folder: boissons }),
    ).rejects.toThrow(gone);
    await expect(
      addLibraryProduct(ADMIN.userId, { name: "Limonade", folder: boissons, bytes: testPng(62, 60) }),
    ).rejects.toThrow(gone);
    folders = await listLibraryFolders(ADMIN.userId);
    expect(folders.some((f) => f.folder === "boissons")).toBe(false);
    expect(folders.some((f) => f.folder === "cremerie")).toBe(true);
    expect((await listLibrary(ADMIN.userId)).filter((p) => p.folder === "epicerie").length).toBe(2);
  });

  it("autres noms : la photo va aussi sur ces produits ; un nom déjà pris est refusé ; la photo du restaurant reste", async () => {
    await addLibraryProduct(ADMIN.userId, { name: "Pomme de terre", folder: "legumes", bytes: testPng(70, 70) });
    const pdt = (await listLibrary(ADMIN.userId)).find((p) => p.name === "Pomme de terre")!;
    const p1 = await item(A.org.id, "Patates grenaille 10kg"),
      p2 = await item(A.org.id, "Patate douce");
    expect((await itemDisplayPhotos(A.ctx, [p1])).has(p1)).toBe(false);
    await updateLibraryPhoto(ADMIN.userId, pdt.id, {
      name: "Pomme de terre",
      aliases: "patate, Patates",
      folder: "legumes",
    });
    expect((await itemDisplayPhotos(A.ctx, [p1])).get(p1)).toBe(`lib:${pdt.id}`);
    await setItemPhoto(A.ctx, p2, testPng(71, 71));
    expect((await itemDisplayPhotos(A.ctx, [p2])).get(p2)).not.toMatch(/^lib:/);
    const other = (await listLibrary(ADMIN.userId)).find((p) => p.name === "aneth")!;
    await expect(
      updateLibraryPhoto(ADMIN.userId, other.id, { name: "aneth", aliases: "patate", folder: "legumes" }),
    ).rejects.toThrow(/déjà le nom/);
    await expect(
      addLibraryProduct(ADMIN.userId, { name: "pommes de terre", folder: "", bytes: testPng(72, 72) }),
    ).rejects.toThrow(/déjà/);
    // Une nouvelle photo « Patate » conviendrait aux mêmes produits : aucune des deux ne s'afficherait plus (C14-077).
    const zip = await addLibraryPhotos(ADMIN.userId, [{ file: "LOT/legumes/patate.webp", bytes: testPng(73, 73) }]);
    expect(zip.added).toEqual([]);
    expect(zip.duplicates[0]!.reason).toMatch(/autre nom de la photo « Pomme de terre »/);
    expect((await itemDisplayPhotos(A.ctx, [p1])).get(p1)).toBe(`lib:${pdt.id}`);
    // Au-delà de 20 autres noms : refusé et dit, au lieu d'être coupé en silence.
    const trop = Array.from({ length: 21 }, (_, i) => `variete${String.fromCharCode(97 + i)}${i}`).join(", ");
    await expect(
      updateLibraryPhoto(ADMIN.userId, pdt.id, { name: "Pomme de terre", aliases: trop, folder: "legumes" }),
    ).rejects.toThrow(/20 autres noms au plus/);
  });

  it("produits sans photo de tous les comptes, les plus fréquents d'abord ; suppression en lot", async () => {
    await item(A.org.id, "Céleri rave");
    await item(B.org.id, "Celeri rave");
    await item(B.org.id, "Fenouil");
    await expect(missingLibraryPhotos(A.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    const m = await missingLibraryPhotos(ADMIN.userId);
    expect(m.top[0]).toMatchObject({ restaurants: 2, products: 2 });
    expect(m.top[0]!.name.toLowerCase()).toContain("rave");
    expect(m.top.some((t) => t.name === "Patates grenaille 10kg")).toBe(false);
    const ids = (await listLibrary(ADMIN.userId)).filter((p) => p.name.startsWith("sirop")).map((p) => p.id);
    expect(await deleteLibraryPhotos(ADMIN.userId, ids)).toBe(2);
  });

  it("un dossier du ZIP rejoint la catégorie du même nom, sinon il la crée avec ses accents (C14-122)", async () => {
    const cree = await createLibraryFolder(ADMIN.userId, "Épices et herbes");
    await addLibraryPhotos(ADMIN.userId, [
      { file: "Épices et Herbes/zaatar.webp", bytes: testPng(71, 70) },
      { file: "Crèmes glacées/sorbet cassis.webp", bytes: testPng(72, 70) },
      { file: "Crèmes glacées/sorbet poire.webp", bytes: testPng(73, 70) },
    ]);
    const dossiers = await listLibraryFolders(ADMIN.userId);
    expect(dossiers.filter((d) => /pices/.test(d.label))).toEqual([
      { folder: cree, label: "Épices et herbes", count: 1 },
    ]);
    expect(dossiers.find((d) => d.folder === "cremes-glacees")).toEqual({
      folder: "cremes-glacees",
      label: "Crèmes glacées",
      count: 2,
    });
  });

  it("un nom long n'est plus coupé à 60 caractères quand on enregistre la fiche (C14-123)", async () => {
    const long = "Filet de poulet fermier jaune des Landes sans peau tranché finement surgelé";
    await addLibraryPhotos(ADMIN.userId, [{ file: `${long}.webp`, bytes: testPng(74, 70) }]);
    const p = (await listLibrary(ADMIN.userId)).find((x) => x.name === long)!;
    await updateLibraryPhoto(ADMIN.userId, p.id, { name: p.name, aliases: "", folder: p.folder });
    expect((await listLibrary(ADMIN.userId)).find((x) => x.id === p.id)!.name).toBe(long);
  });
});
