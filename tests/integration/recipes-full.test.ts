import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { DEFAULT_TARGET_MARGIN_PCT, getRecipe, subRecipeOptions } from "@/lib/services/purchasing/recipes-lecture";
import { duplicateRecipe, saveRecipe } from "@/lib/services/purchasing/recipes";
import { suggestedPrice } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let beurre: string, farine: string, oeuf: string, pate: string, tarte: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recettes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Recettes SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" });
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      catalogPriceHt: "10",
      allergens: ["lait"],
    })
  ).id;
  farine = (
    await createProduct(A.ctx, {
      name: "Farine T55",
      unit: "kg",
      category: "food",
      catalogPriceHt: "1",
      allergens: ["gluten"],
      allergenTraces: ["fruits_coque", "gluten"],
    })
  ).id;
  oeuf = (
    await createProduct(A.ctx, {
      name: "Œuf",
      unit: "pièce",
      category: "food",
      catalogPriceHt: "0.30",
      allergens: ["oeufs", "inconnu"],
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Allergènes des produits", () => {
  it("garde les codes connus et retire des traces ce qui est déjà « contient »", async () => {
    const opts = await subRecipeOptions(A.ctx);
    expect(opts).toEqual([]);
    const f = (await import("@/lib/services/purchasing/recipes-lecture")).recipeItemOptions;
    const items = await f(A.ctx);
    expect(items.find((i) => i.id === farine)).toMatchObject({
      allergens: ["gluten"],
      allergenTraces: ["fruits_coque"],
    });
    expect(items.find((i) => i.id === oeuf)!.allergens).toEqual(["oeufs"]);
  });
});

describe("Sous-recettes", () => {
  it("coûte une préparation au rendement et la propage dans une autre fiche", async () => {
    // Pâte sablée : 0,5 kg farine (0,50) + 250 g beurre (2,50) + 4 œufs (1,20) = 4,20 pour 1 kg
    pate = (
      await saveRecipe(A.ctx, null, {
        name: "Pâte sablée",
        course: "preparation",
        portions: "1",
        yieldQuantity: "1",
        yieldUnit: "kg",
        steps: ["Sabler la farine et le beurre.", "", "Ajouter les œufs."],
        lines: [
          { itemId: farine, quantity: "0.5", unit: "kg" },
          { itemId: beurre, quantity: "250", unit: "g" },
          { itemId: oeuf, quantity: "4", unit: "pièce" },
        ],
      })
    ).id;
    const p = (await getRecipe(A.ctx, pate))!;
    expect(p.cost.totalCost!.toFixed()).toBe("4.20");
    expect(p.recipe.steps).toEqual(["Sabler la farine et le beurre.", "Ajouter les œufs."]);
    // Tarte (8 parts) : 400 g de pâte (1,68) + 2 œufs (0,60) = 2,28
    tarte = (
      await saveRecipe(A.ctx, null, {
        name: "Tarte aux pommes",
        course: "dessert",
        portions: "8",
        sellingPriceTtc: "6,60",
        vatRate: "0.10",
        targetMarginPct: "75",
        allergenTraces: ["sesame"],
        lines: [
          { subRecipeId: pate, quantity: "400", unit: "g" },
          { itemId: oeuf, quantity: "2", unit: "pièce" },
        ],
      })
    ).id;
    const t = (await getRecipe(A.ctx, tarte))!;
    expect(t.cost.totalCost!.toFixed()).toBe("2.28");
    expect(t.cost.costPerPortion!.amount.toString()).toBe("0.285");
    expect(t.shares.map((x) => x!.toString())).toEqual(["73.7", "26.3"]);
    expect(t.lines[0]).toMatchObject({ kind: "recipe", name: "Pâte sablée" });
    expect(t.allergens).toMatchObject({ contains: ["gluten", "oeufs", "lait"], traces: ["fruits_coque", "sesame"] });
    expect((await getRecipe(A.ctx, pate))!.usedBy).toEqual([{ id: tarte, name: "Tarte aux pommes", archived: false }]);
    // Prix conseillé : 0,285 / (1 − 0,75) = 1,14 HT ; × 1,10 = 1,254 → 1,30 TTC
    const sug = suggestedPrice(t.cost.costPerPortion!, t.recipe.targetMarginPct!, t.recipe.vatRate)!;
    expect(sug.ht.round().toFixed()).toBe("1.14");
    expect(sug.ttcRounded.toFixed()).toBe("1.30");
    expect(DEFAULT_TARGET_MARGIN_PCT).toBe("70");
  });

  it("accepte une préparation en portions", async () => {
    const r = await saveRecipe(A.ctx, null, {
      name: "Demi-pâte",
      course: "preparation",
      portions: "1",
      lines: [{ subRecipeId: pate, quantity: "0,5", unit: "portion" }],
    });
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("2.10");
  });

  it("refuse une boucle, une unité incompatible et un changement de rendement cassant", async () => {
    await expect(
      saveRecipe(A.ctx, pate, {
        name: "Pâte sablée",
        course: "preparation",
        portions: "1",
        yieldQuantity: "1",
        yieldUnit: "kg",
        lines: [{ subRecipeId: tarte, quantity: "1", unit: "portion" }],
      }),
    ).rejects.toThrow(/utilise déjà cette fiche/);
    await expect(
      saveRecipe(A.ctx, null, {
        name: "Mauvaise unité",
        course: "plat",
        portions: "1",
        lines: [{ subRecipeId: pate, quantity: "1", unit: "L" }],
      }),
    ).rejects.toThrow(/s'utilise en/);
    await expect(
      saveRecipe(A.ctx, pate, {
        name: "Pâte sablée",
        course: "preparation",
        portions: "1",
        yieldQuantity: "10",
        yieldUnit: "pièce",
        lines: [{ itemId: farine, quantity: "0.5", unit: "kg" }],
      }),
    ).rejects.toThrow(/utilise cette préparation en g/);
    await expect(
      saveRecipe(A.ctx, null, { name: "Sans rendement", course: "plat", portions: "1", yieldQuantity: "2", lines: [] }),
    ).rejects.toThrow(/Rendement/);
  });

  it("isole les organisations", async () => {
    await expect(
      saveRecipe(B.ctx, null, {
        name: "Vol",
        course: "plat",
        portions: "1",
        lines: [{ subRecipeId: pate, quantity: "1", unit: "portion" }],
      }),
    ).rejects.toThrow(/préparation inconnue/);
    await expect(duplicateRecipe(B.ctx, tarte)).rejects.toThrow(/introuvable/);
  });
});

describe("Duplication", () => {
  it("copie lignes, étapes et allergènes sous un nom libre", async () => {
    const c1 = await duplicateRecipe(A.ctx, tarte);
    const c2 = await duplicateRecipe(A.ctx, tarte);
    expect(c1.name).toBe("Tarte aux pommes (copie)");
    expect(c2.name).toBe("Tarte aux pommes (copie 2)");
    const got = (await getRecipe(A.ctx, c1.id))!;
    expect(got.lines).toHaveLength(2);
    expect(got.cost.totalCost!.toFixed()).toBe("2.28");
    expect(got.recipe.allergenTraces).toEqual(["sesame"]);
  });

  it("un nom de 120 signes se duplique aussi (la recherche d'un nom libre ne s'arrêtait jamais, C13-033)", async () => {
    const long = await saveRecipe(A.ctx, null, {
      name: "x".repeat(120),
      course: "dessert",
      portions: "1",
      lines: [{ itemId: farine, quantity: "1", unit: "kg" }],
    });
    const c1 = await duplicateRecipe(A.ctx, long.id);
    const c2 = await duplicateRecipe(A.ctx, long.id);
    expect(c1.name).toBe(`${"x".repeat(100)} (copie)`);
    expect(c2.name).toBe(`${"x".repeat(100)} (copie 2)`);
  });
});
