import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createProduct,
  setProductArchived,
  setProductContent,
  updateProduct,
} from "@/lib/services/purchasing/products";
import { getRecipe, listRecipes, recipeItemOptions, recipesUsingItem } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let vin: string, sirop: string, citron: string, creme: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cocktails");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Cocktails SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Bar" });
  vin = (
    await createProduct(A.ctx, {
      name: "Vin blanc Muscadet 75cl",
      unit: "bouteille",
      category: "beverage",
      catalogPriceHt: "6",
    })
  ).id;
  sirop = (
    await createProduct(A.ctx, {
      name: "Sirop de sucre de canne",
      unit: "bouteille",
      category: "beverage",
      catalogPriceHt: "7",
    })
  ).id;
  citron = (await createProduct(A.ctx, { name: "Jus de citron", unit: "L", category: "food", catalogPriceHt: "5" })).id;
  creme = (await createProduct(A.ctx, { name: "Crème liquide", unit: "kg", category: "food", catalogPriceHt: "4" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Fiche technique en L, cl et ml (v0.327)", () => {
  it("lit 75 cl dans le nom et calcule seul le coût de 12 cl", async () => {
    const opts = await recipeItemOptions(A.ctx);
    expect(opts.find((o) => o.id === vin)!.content).toEqual({ quantity: "75", unit: "cl", detected: true });
    const id = (
      await saveRecipe(A.ctx, null, {
        name: "Verre de vin",
        course: "boisson",
        portions: "1",
        lines: [
          { itemId: vin, quantity: "12", unit: "cl" },
          { itemId: citron, quantity: "5", unit: "ml" },
        ],
      })
    ).id;
    // 12/75 × 6 = 0,96 ; 0,005 L × 5 = 0,025 ; total 0,985 → 0,99 au centime
    expect((await getRecipe(A.ctx, id))!.cost.totalCost!.toFixed()).toBe("0.99");
  });

  it("refuse une bouteille sans contenance, puis l'accepte une fois la contenance indiquée", async () => {
    const line = { itemId: sirop, quantity: "2", unit: "cl" };
    await expect(
      saveRecipe(A.ctx, null, { name: "Ti-punch", course: "boisson", portions: "1", lines: [line] }),
    ).rejects.toThrow(/contenance/);
    await expect(setProductContent(B.ctx, sirop, "70", "cl")).rejects.toThrow(/introuvable/);
    await expect(setProductContent(A.ctx, sirop, "-1", "cl")).rejects.toThrow(/invalide/);
    await setProductContent(A.ctx, sirop, "70", "cl");
    const id = (await saveRecipe(A.ctx, null, { name: "Ti-punch", course: "boisson", portions: "1", lines: [line] }))
      .id;
    expect((await getRecipe(A.ctx, id))!.cost.totalCost!.toFixed()).toBe("0.20");
  });

  it("ne convertit jamais kg ↔ L sans densité", async () => {
    await expect(
      saveRecipe(A.ctx, null, {
        name: "Chantilly",
        course: "dessert",
        portions: "1",
        lines: [{ itemId: creme, quantity: "10", unit: "cl" }],
      }),
    ).rejects.toThrow(/densité/);
    await expect(setProductContent(A.ctx, creme, "1", "L")).rejects.toThrow(/pas de contenance/);
  });

  it("la contenance se règle aussi sur la fiche produit (et se retire)", async () => {
    const base = {
      name: "Sirop de sucre de canne",
      unit: "bouteille" as const,
      category: "beverage",
      catalogPriceHt: "7",
    };
    let row = await updateProduct(A.ctx, sirop, { ...base, netQuantity: "1,5", netUnit: "L" });
    expect([row.netQuantity, row.netUnit]).toEqual(["1.5000", "L"]);
    row = await updateProduct(A.ctx, sirop, base);
    expect([row.netQuantity, row.netUnit]).toEqual(["1.5000", "L"]);
    row = await updateProduct(A.ctx, sirop, { ...base, netQuantity: "", netUnit: "cl" });
    expect([row.netQuantity, row.netUnit]).toEqual([null, null]);
  });

  it("contenance retirée : la fiche dit quel ingrédient n'a plus de coût et quoi corriger (CMD-351)", async () => {
    // Le test d'avant a retiré la contenance du sirop, dosé en cl dans le Ti-punch.
    const punch = (await listRecipes(A.ctx)).find((r) => r.recipe.name === "Ti-punch")!;
    expect([punch.cost.totalCost, punch.cost.missingPrices, punch.cost.unconvertible]).toEqual([null, 0, 1]);
    expect(punch.lines[0]!.issue).toMatch(/Sirop de sucre de canne.*indiquez sa contenance/);
    await setProductContent(A.ctx, sirop, "70", "cl");
    const fixed = (await getRecipe(A.ctx, punch.recipe.id))!;
    expect(fixed.lines[0]!.issue).toBeNull();
    expect(fixed.cost.totalCost!.toFixed()).toBe("0.20");
  });

  it("changer l'unité d'un produit garde le coût des plats qui l'utilisent (« bouteille » devient « fût »)", async () => {
    const base = { name: "Bière de garde", category: "beverage" as const, catalogPriceHt: "8" };
    const biere = (await createProduct(A.ctx, { ...base, unit: "bouteille" })).id;
    const id = (
      await saveRecipe(A.ctx, null, {
        name: "Carbonade",
        course: "plat",
        portions: "1",
        lines: [{ itemId: biere, quantity: "0.5", unit: "bouteille" }],
      })
    ).id;
    expect((await getRecipe(A.ctx, id))!.cost.totalCost!.toFixed()).toBe("4.00");
    await updateProduct(A.ctx, biere, { ...base, unit: "fût" });
    expect((await getRecipe(A.ctx, id))!.cost.totalCost?.toFixed()).toBe("4.00");
    // La composition datée (ventes passées, stock théorique) suit aussi, et la fiche s'enregistre de nouveau.
    const { rows } = await pool.query("SELECT lines FROM recipe_versions WHERE recipe_id = $1", [id]);
    expect(rows.flatMap((r) => r.lines.map((l: { unit: string }) => l.unit))).toEqual(rows.map(() => "fût"));
    await saveRecipe(A.ctx, id, {
      name: "Carbonade",
      course: "plat",
      portions: "1",
      lines: [{ itemId: biere, quantity: "0.25", unit: "fût" }],
    });
    expect((await getRecipe(A.ctx, id))!.cost.totalCost!.toFixed()).toBe("2.00");
  });

  it("produit archivé : la fiche garde son nom et son coût, et dit quelles fiches l'utilisent", async () => {
    const sel = (await createProduct(A.ctx, { name: "Sel fumé", unit: "kg", category: "food", catalogPriceHt: "10" }))
      .id;
    const id = (
      await saveRecipe(A.ctx, null, {
        name: "Saumon fumé maison",
        course: "entree",
        portions: "1",
        lines: [{ itemId: sel, quantity: "100", unit: "g" }],
      })
    ).id;
    expect((await recipesUsingItem(A.ctx, sel)).map((r) => r.name)).toEqual(["Saumon fumé maison"]);
    expect(await recipesUsingItem(B.ctx, sel)).toEqual([]);
    await setProductArchived(A.ctx, sel, true);
    const r = (await getRecipe(A.ctx, id))!;
    expect(r.lines[0]).toMatchObject({ name: "Sel fumé", archived: true });
    expect(r.cost.totalCost!.toFixed()).toBe("1.00");
    expect((await recipeItemOptions(A.ctx)).some((o) => o.id === sel)).toBe(false);
    const kept = (await recipeItemOptions(A.ctx, undefined, [sel])).find((o) => o.id === sel);
    expect(kept?.name).toBe("Sel fumé (archivé)");
    expect(kept?.price).toMatch(/^10(\.0+)?$/);
    expect((await recipeItemOptions(B.ctx, undefined, [sel])).some((o) => o.id === sel)).toBe(false);
  });
});
