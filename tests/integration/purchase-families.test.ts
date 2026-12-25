import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SharedSettingError } from "@/lib/services/core/scope";
import {
  FamilySettingsError,
  createFamily,
  deleteFamily,
  listFamilySettings,
  listProductFamilies,
  readFamilyImage,
  renameFamily,
  saveFamilyOrder,
  setFamilyIcon,
  setFamilyImage,
} from "@/lib/services/purchasing/purchase-families";
import { orderFamilies } from "@/lib/purchasing/family-settings";
import { familyKey } from "@/lib/purchasing/product-images";
import { productVocabulary, setProductFamily } from "@/lib/services/purchasing/products";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

// Produits fictifs (aucune donnée réelle).
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
const familiesOf = async (orgId: string) =>
  (
    await db
      .select({ name: schema.purchaseItems.name, family: schema.purchaseItems.family })
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.organizationId, orgId))
  ).reduce<Record<string, string | null>>((o, r) => ({ ...o, [r.name]: r.family }), {});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bistrot");
  B = await makeTenant("Brasserie");
  const [co] = await db
    .insert(schema.companies)
    .values({ organizationId: A.org.id, legalName: "Société fictive" })
    .returning({ id: schema.companies.id });
  await db
    .insert(schema.establishments)
    .values({ organizationId: A.org.id, companyId: co!.id, name: "Bistrot du port" });
  const items: [string, string][] = [
    ["Eau gazeuse", "Boissons"],
    ["Jus de pomme", "Boissons"],
    ["Baguette", "Boulangerie"],
    ["Jambon", "Charcuterie"],
    ["Beurre", "Crèmerie"],
    ["Saucisson", "charcuterie"],
  ];
  for (const [name, family] of items)
    await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.org.id, name, unit: "pièce", category: "food", family });
  await db
    .insert(schema.purchaseItems)
    .values({ organizationId: B.org.id, name: "Eau plate", unit: "pièce", category: "beverage", family: "Boissons" });
});
afterAll(async () => {
  await pool.end();
});

describe("catégories des produits par restaurant (v0.356)", () => {
  it("range les catégories, sans toucher l'autre restaurant", async () => {
    await saveFamilyOrder(A.ctx, ["Crèmerie", "Boissons", "Inconnue", "Boulangerie"]);
    const s = await listFamilySettings(A.ctx);
    expect(orderFamilies(["Boissons", "Boulangerie", "Charcuterie", "Crèmerie", "Autres"], s)).toEqual([
      "Crèmerie",
      "Boissons",
      "Boulangerie",
      "Charcuterie",
      "Autres",
    ]);
    expect(Object.keys(await listFamilySettings(B.ctx))).toHaveLength(0);
    await expect(saveFamilyOrder({ ...A.ctx, role: "viewer" }, ["Boissons"])).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("renommer change la famille de tous ses produits (toutes écritures) et garde l'ordre", async () => {
    const r = await renameFamily(A.ctx, { from: "Charcuterie", to: "  salaisons " });
    expect(r).toMatchObject({ family: "Salaisons", products: 2, merged: false });
    const f = await familiesOf(A.org.id);
    expect([f["Jambon"], f["Saucisson"]]).toEqual(["Salaisons", "Salaisons"]);
    expect((await familiesOf(B.org.id))["Eau plate"]).toBe("Boissons");
    const r2 = await renameFamily(A.ctx, { from: "Crèmerie", to: "Produits laitiers" });
    expect(r2.merged).toBe(false);
    expect(orderFamilies(["Boissons", "Produits laitiers"], await listFamilySettings(A.ctx))).toEqual([
      "Produits laitiers",
      "Boissons",
    ]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "purchase_family.rename")));
    expect(audit).toHaveLength(2);
  });

  it("renommer vers une catégorie existante regroupe les produits", async () => {
    // C03-238 : regrouper supprime une catégorie pour tous les restaurants ; refusé à qui n'en gère qu'une partie.
    await expect(
      renameFamily({ ...A.ctx, establishmentIds: [] }, { from: "Boulangerie", to: "Boissons" }),
    ).rejects.toBeInstanceOf(SharedSettingError);
    expect((await familiesOf(A.org.id))["Baguette"]).toBe("Boulangerie");
    const r = await renameFamily(A.ctx, { from: "Boulangerie", to: "Boissons" });
    expect(r).toMatchObject({ merged: true, products: 1 });
    expect((await familiesOf(A.org.id))["Baguette"]).toBe("Boissons");
    await expect(renameFamily(A.ctx, { from: "Boissons", to: "Autres" })).rejects.toBeInstanceOf(FamilySettingsError);
    await expect(renameFamily(B.ctx, { from: "Salaisons", to: "X" })).rejects.toBeInstanceOf(FamilySettingsError);
  });

  it("icône choisie, puis image importée de la taille d'une icône, lisible par son seul restaurant", async () => {
    await setFamilyIcon(A.ctx, { family: "Boissons", icon: "ice" });
    expect((await listFamilySettings(A.ctx))["boissons"]).toMatchObject({ icon: "ice", imageVersion: null });
    await expect(setFamilyIcon(A.ctx, { family: "Boissons", icon: "../etc" })).rejects.toBeInstanceOf(
      FamilySettingsError,
    );
    await expect(setFamilyImage(A.ctx, { family: "Boissons", bytes: testPng(800, 800) })).rejects.toThrow(
      /trop grande/,
    );
    await expect(
      setFamilyImage(A.ctx, { family: "Boissons", bytes: new Uint8Array([1, 2, 3, 4]) }),
    ).rejects.toBeInstanceOf(FamilySettingsError);
    await setFamilyImage(A.ctx, { family: "Boissons", bytes: testPng(128, 128) });
    const s = (await listFamilySettings(A.ctx))["boissons"]!;
    expect(s).toMatchObject({ icon: null });
    expect(s.imageVersion).toBeTruthy();
    expect((await readFamilyImage(A.ctx, s.id)).mime).toBe("image/png");
    await expect(readFamilyImage(B.ctx, s.id)).rejects.toBeInstanceOf(FamilySettingsError);
    await setFamilyIcon(A.ctx, { family: "Boissons", icon: "" });
    expect((await listFamilySettings(A.ctx))["boissons"]).toMatchObject({ icon: null, imageVersion: null });
  });

  it("ajoute une catégorie vide, puis y range un produit (v0.366)", async () => {
    const r = await createFamily(A.ctx, { name: "  épicerie fine " });
    expect(r.family).toBe("Épicerie fine");
    expect((await listProductFamilies(A.ctx)).find((f) => f.family === "Épicerie fine")).toEqual({
      family: "Épicerie fine",
      count: 0,
    });
    expect((await listProductFamilies(B.ctx)).some((f) => f.family === "Épicerie fine")).toBe(false);
    await expect(createFamily(A.ctx, { name: "epicerie fine" })).rejects.toThrow(/existe déjà/);
    await expect(createFamily(A.ctx, { name: "Boissons" })).rejects.toThrow(/existe déjà/);
    await expect(createFamily(A.ctx, { name: "Autres" })).rejects.toBeInstanceOf(FamilySettingsError);
    await expect(createFamily({ ...A.ctx, role: "viewer" }, { name: "Truc" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    expect((await productVocabulary(A.ctx)).families).toContain("Épicerie fine");
    await setFamilyIcon(A.ctx, { family: "Épicerie fine", icon: "ice" });
    const [beurre] = await db
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.organizationId, A.org.id), eq(schema.purchaseItems.name, "Beurre")));
    expect(await setProductFamily(A.ctx, beurre!.id, "Epicerie fine")).toBe("Épicerie fine");
  });

  it("supprimer une catégorie déplace ses produits dans celle choisie, sans en perdre (v0.366)", async () => {
    await expect(deleteFamily(A.ctx, { family: "Salaisons", to: "" })).rejects.toThrow(/Choisissez/);
    await expect(deleteFamily(A.ctx, { family: "Salaisons", to: "salaisons" })).rejects.toThrow(/autre catégorie/);
    await expect(deleteFamily(A.ctx, { family: "Salaisons", to: "Inconnue" })).rejects.toBeInstanceOf(
      FamilySettingsError,
    );
    await expect(deleteFamily(B.ctx, { family: "Salaisons", to: "Boissons" })).rejects.toBeInstanceOf(
      FamilySettingsError,
    );
    const r = await deleteFamily(A.ctx, { family: "Salaisons", to: "Épicerie fine" });
    expect(r).toEqual({ family: "Salaisons", to: "Épicerie fine", products: 2 });
    const f = await familiesOf(A.org.id);
    expect([f["Jambon"], f["Saucisson"], f["Beurre"]]).toEqual(["Épicerie fine", "Épicerie fine", "Épicerie fine"]);
    expect((await listProductFamilies(A.ctx)).some((x) => x.family === "Salaisons")).toBe(false);
    // Vers « Autres » : les produits n'ont plus de catégorie, ils restent là.
    const r2 = await deleteFamily(A.ctx, { family: "Épicerie fine", to: "Autres" });
    expect(r2.products).toBe(3);
    expect((await familiesOf(A.org.id))["Jambon"]).toBeNull();
    expect(Object.keys(await familiesOf(A.org.id))).toHaveLength(6);
    expect((await listFamilySettings(A.ctx))[familyKey("Épicerie fine")]).toBeUndefined();
    // Une catégorie vide se supprime sans rien déplacer.
    await createFamily(A.ctx, { name: "Vide" });
    expect((await deleteFamily(A.ctx, { family: "Vide", to: "Autres" })).products).toBe(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "purchase_family.delete")));
    expect(audit).toHaveLength(3);
  });
});
