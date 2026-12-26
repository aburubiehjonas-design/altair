import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { clearPublicAllergensCache, publicAllergenMenu, setAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { makeTenant, resetTestDatabase } from "./helpers";

/** HX-17 (audit HACCP v0.610) : changer de fournisseur principal remet les allergènes « à vérifier ». */
let A: Awaited<ReturnType<typeof makeTenant>>;
let token: string, itemId: string, supA: string, supB: string;
const menu = () => {
  clearPublicAllergensCache();
  return publicAllergenMenu(token);
};
const base = { name: "Crème 35 %", unit: "L" as const, category: "food" as const, allergens: ["lait"] };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fournisseur");
  const est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Fourn SAS" })).id,
      name: "Bistrot",
    })
  ).id;
  supA = (await createSupplier(A.ctx, { name: "Laiterie A" })).id;
  supB = (await createSupplier(A.ctx, { name: "Laiterie B" })).id;
  itemId = (await createProduct(A.ctx, { ...base, defaultSupplierId: supA, allergensVerified: true })).id;
  await saveRecipe(A.ctx, null, {
    name: "Panna cotta",
    course: "dessert",
    portions: "1",
    sellingPriceTtc: "8",
    lines: [{ itemId, quantity: "0.1", unit: "L" }],
  });
  token = (await setAllergenPage(A.ctx, est, "activer"))!.token;
});
afterAll(async () => {
  await pool.end();
});

describe("HX-17 : changement de fournisseur", () => {
  it("produit vérifié chez A : le plat est vérifié sur la page client", async () => {
    expect((await menu())?.dishes[0]).toMatchObject({ name: "Panna cotta", unverified: false });
  });
  it("autre modification (même fournisseur) : la vérification reste", async () => {
    const r = await updateProduct(A.ctx, itemId, {
      ...base,
      defaultSupplierId: supA,
      allergensVerified: true,
      catalogPriceHt: "4.2",
    });
    expect(r.allergensVerifiedAt).not.toBeNull();
  });
  it("fournisseur A → B, case restée cochée : produit et plat « non vérifiés », raison au journal", async () => {
    const r = await updateProduct(A.ctx, itemId, { ...base, defaultSupplierId: supB, allergensVerified: true });
    expect(r.allergensVerifiedAt).toBeNull();
    expect(r.allergensVerifiedBy).toBeNull();
    expect((await menu())?.dishes[0]).toMatchObject({ name: "Panna cotta", unverified: true });
    const { rows } = await pool.query(
      `SELECT reason FROM audit_log WHERE entity_id = $1 AND action = 'product.update' ORDER BY created_at DESC LIMIT 1`,
      [itemId],
    );
    expect(rows[0]?.reason).toContain("Nouveau fournisseur");
  });
  it("vérification refaite (nouvel enregistrement coché) : le plat redevient vérifié", async () => {
    const r = await updateProduct(A.ctx, itemId, { ...base, defaultSupplierId: supB, allergensVerified: true });
    expect(r.allergensVerifiedBy).toBe(A.ctx.userId);
    expect((await menu())?.dishes[0]).toMatchObject({ unverified: false });
  });
  it("fournisseur retiré (aucun nouveau produit) : la vérification reste", async () => {
    const r = await updateProduct(A.ctx, itemId, { ...base, defaultSupplierId: null, allergensVerified: true });
    expect(r.allergensVerifiedAt).not.toBeNull();
  });
});
