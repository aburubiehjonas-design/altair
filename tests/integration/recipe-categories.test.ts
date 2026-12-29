import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { DEFAULT_RECIPE_CATEGORIES } from "@/lib/recipes/categories";
import {
  deleteRecipeCategory,
  listRecipeCategories,
  moveRecipeCategory,
  saveRecipeCategory,
} from "@/lib/services/purchasing/recipe-categories";
import { duplicateRecipe, saveRecipe } from "@/lib/services/purchasing/recipes";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Categories");
  B = await makeTenant("Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("Catégories des fiches techniques (v0.221)", () => {
  it("crée d'office la liste d'un restaurant, une seule fois, par organisation", async () => {
    const a = await listRecipeCategories(A.ctx);
    expect(a.map((c) => c.name)).toEqual(DEFAULT_RECIPE_CATEGORIES.map((c) => c.name));
    expect((await listRecipeCategories(A.ctx)).length).toBe(a.length);
    const b = await listRecipeCategories(B.ctx);
    expect(b.every((c) => c.organizationId === B.ctx.organizationId)).toBe(true);
  });

  it("ajoute, renomme, change l'icône, réordonne ; refuse un doublon et une icône inconnue", async () => {
    const id = await saveRecipeCategory(A.ctx, null, { name: "Suggestions du chef", icon: "cooking" });
    let list = await listRecipeCategories(A.ctx);
    expect(list.at(-1)!.id).toBe(id);
    await moveRecipeCategory(A.ctx, id, -1);
    list = await listRecipeCategories(A.ctx);
    expect(list.at(-2)!.id).toBe(id);
    await saveRecipeCategory(A.ctx, id, { name: "Ardoise", icon: "pie" });
    expect((await listRecipeCategories(A.ctx)).find((c) => c.id === id)).toMatchObject({
      name: "Ardoise",
      icon: "pie",
    });
    await expect(saveRecipeCategory(A.ctx, null, { name: "pizzas", icon: "pizza" })).rejects.toThrow("déjà ce nom");
    await expect(saveRecipeCategory(A.ctx, null, { name: "Autre", icon: "../../etc" })).rejects.toThrow(
      "Icône inconnue",
    );
  });

  it("une fiche garde la catégorie choisie (copie comprise) ; une catégorie d'une autre organisation est refusée ; supprimée, la fiche redevient automatique", async () => {
    const cats = await listRecipeCategories(A.ctx);
    const desserts = cats.find((c) => c.key === "desserts")!;
    const other = (await listRecipeCategories(B.ctx))[0]!;
    await expect(
      saveRecipe(A.ctx, null, { name: "Intrus", course: "plat", portions: "1", categoryId: other.id, lines: [] }),
    ).rejects.toThrow("Catégorie introuvable");
    const id = (
      await saveRecipe(A.ctx, null, {
        name: "Pizza sucrée",
        course: "dessert",
        portions: "1",
        categoryId: desserts.id,
        lines: [],
      })
    ).id;
    expect((await getRecipe(A.ctx, id))!.recipe.categoryId).toBe(desserts.id);
    const copy = await duplicateRecipe(A.ctx, id);
    expect((await getRecipe(A.ctx, copy.id))!.recipe.categoryId).toBe(desserts.id);
    // Enregistrement sans le champ : la catégorie reste.
    await saveRecipe(A.ctx, id, { name: "Pizza sucrée", course: "dessert", portions: "1", lines: [] });
    expect((await getRecipe(A.ctx, id))!.recipe.categoryId).toBe(desserts.id);
    await deleteRecipeCategory(A.ctx, desserts.id);
    expect((await getRecipe(A.ctx, id))!.recipe.categoryId).toBeNull();
    await expect(deleteRecipeCategory(B.ctx, cats[0]!.id)).rejects.toThrow("Catégorie introuvable");
  });
});
