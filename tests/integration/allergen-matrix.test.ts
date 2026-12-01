import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createProduct } from "@/lib/services/products";
import { saveRecipe } from "@/lib/services/stock";
import { allergenMatrix, getAllergenPage, publicAllergenMenu, setAllergenPage } from "@/lib/services/allergen-matrix";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Allergenes");
  B = await makeTenant("Voisin");
  est = (await createEstablishment(A.ctx, { companyId: (await createCompany(A.ctx, { legalName: "All SAS" })).id, name: "Bistrot" })).id;
  estB = (await createEstablishment(B.ctx, { companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id, name: "Voisin" })).id;
  const farine = await createProduct(A.ctx, { name: "Farine T55", unit: "kg", category: "food", allergens: ["gluten"] });
  const beurre = await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food", allergens: ["lait"], allergenTraces: ["fruits_coque"] });
  const sel = await createProduct(A.ctx, { name: "Sel", unit: "kg", category: "food" });
  const pate = await saveRecipe(A.ctx, null, { name: "Pâte brisée", course: "preparation", portions: "1", lines: [{ itemId: farine.id, quantity: "0.2", unit: "kg" }, { itemId: beurre.id, quantity: "0.1", unit: "kg" }] });
  await saveRecipe(A.ctx, null, { name: "Tarte salée", course: "plat", portions: "6", sellingPriceTtc: "14", lines: [{ subRecipeId: pate.id, quantity: "1", unit: "portion" }, { itemId: sel.id, quantity: "0.01", unit: "kg" }] });
});
afterAll(async () => { await pool.end(); });

describe("matrice des allergènes", () => {
  it("calcule les allergènes à travers les sous-recettes et signale les produits non renseignés", async () => {
    const { dishes } = await allergenMatrix(A.ctx);
    expect(dishes.map((d) => d.name)).toEqual(["Tarte salée"]);
    expect(dishes[0]).toMatchObject({ contains: ["gluten", "lait"], traces: ["fruits_coque"], undeclared: ["Sel"] });
  });
  it("page publique : activée, lisible sans connexion, sans le détail interne ; désactivable et changeable", async () => {
    expect(await getAllergenPage(A.ctx, est)).toBeNull();
    const p = await setAllergenPage(A.ctx, est, "activer");
    const pub = await publicAllergenMenu(p!.token);
    expect(pub?.establishmentName).toBe("Bistrot");
    expect(pub?.dishes[0]).not.toHaveProperty("undeclared");
    const p2 = await setAllergenPage(A.ctx, est, "nouvelle_adresse");
    expect(p2!.token).not.toBe(p!.token);
    expect(await publicAllergenMenu(p!.token)).toBeNull();
    await setAllergenPage(A.ctx, est, "desactiver");
    expect(await publicAllergenMenu(p2!.token)).toBeNull();
    expect(await publicAllergenMenu("../../etc")).toBeNull();
  });
  it("droits et isolation", async () => {
    await expect(setAllergenPage({ ...A.ctx, role: "staff" }, est, "activer")).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(setAllergenPage(B.ctx, est, "activer")).rejects.toThrow();
    expect((await allergenMatrix(B.ctx)).dishes).toHaveLength(0);
    void estB;
  });
});
