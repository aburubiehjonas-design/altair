import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { getRecipe, listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe, setRecipeArchived } from "@/lib/services/purchasing/recipes";
import { importRecipes, planRecipeImport } from "@/lib/services/purchasing/recipe-import";
import { listItems } from "@/lib/services/purchasing/stock";
import { RecipeFileError, extractRecipes } from "@/lib/imports/recipe-file";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const table = [
  [
    "Fiche",
    "Portions",
    "Prix de vente TTC",
    "Rendement",
    "Unité de rendement",
    "Ingrédient",
    "Quantité",
    "Unité",
    "Perte %",
  ],
  ["Sauce citron", "4", "", "50", "cl", "Jus de citron", "20", "cl", ""],
  ["", "", "", "", "", "Sucre", "100", "g", ""],
  ["Ti-punch", "1", "8,50", "", "", "Rhum agricole", "4", "cl", ""],
  ["", "", "", "", "", "Sauce citron", "2", "cl", ""],
  ["", "", "", "", "", "Citron vert", "0,25", "pièce", ""],
  ["Chantilly", "10", "", "", "", "Crème liquide", "50", "cl", ""],
  ["Tarte", "8", "", "", "", "Farine", "250", "g", "0"],
];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Import fiches");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Import SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Bar" });
  await createProduct(A.ctx, {
    name: "Rhum agricole blanc 70cl",
    unit: "bouteille",
    category: "beverage",
    catalogPriceHt: "14",
  });
  await createProduct(A.ctx, { name: "Jus de citron", unit: "L", category: "food", catalogPriceHt: "5" });
  await createProduct(A.ctx, { name: "Sucre", unit: "kg", category: "food", catalogPriceHt: "2" });
  await createProduct(A.ctx, { name: "Citron vert", unit: "pièce", category: "food", catalogPriceHt: "0.40" });
  await createProduct(A.ctx, { name: "Crème liquide", unit: "kg", category: "food", catalogPriceHt: "4" });
  const farine = await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food", catalogPriceHt: "1" });
  await saveRecipe(A.ctx, null, {
    name: "Tarte",
    course: "dessert",
    portions: "8",
    lines: [{ itemId: farine.id, quantity: "0.2", unit: "kg" }],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Import de fiches techniques (v0.325)", () => {
  it("aperçu : relie les produits (début de nom), les préparations du fichier, bloque kg ↔ L et ignore l'existant", async () => {
    const plan = await planRecipeImport(A.ctx, extractRecipes(table).recipes, false);
    const by = Object.fromEntries(plan.recipes.map((r) => [r.name, r]));
    expect(by["Sauce citron"]!.status).toBe("ready");
    expect(by["Ti-punch"]!.status).toBe("ready");
    expect(by["Ti-punch"]!.lines.map((l) => l.match?.kind)).toEqual(["item", "file", "item"]);
    expect(by["Ti-punch"]!.lines[0]!.match!.name).toBe("Rhum agricole blanc 70cl");
    expect(by["Chantilly"]!.status).toBe("blocked");
    expect(by["Chantilly"]!.problems[0]).toMatch(/densité/);
    expect(by["Tarte"]!.status).toBe("exists");
  });

  it("crée les fiches prêtes, préparations d'abord, avec un coût calculé seul", async () => {
    const r = await importRecipes(A.ctx, extractRecipes(table).recipes, { createMissing: false });
    expect(r.created.map((c) => c.name)).toEqual(["Sauce citron", "Ti-punch"]);
    expect(r.skipped.sort()).toEqual(["Chantilly", "Tarte"]);
    const punch = (await getRecipe(A.ctx, r.created[1]!.id))!;
    // 4/70 × 14 = 0,80 ; sauce : (0,2 L × 5 + 0,1 kg × 2) = 1,20 pour 50 cl → 2 cl = 0,048 ; citron 0,10 → 0,948 → 0,95
    expect(punch.cost.totalCost!.toFixed()).toBe("0.95");
    // Boisson alcoolisée reconnue au nom : TVA à 20 %, pas à 10 % (C03-145).
    expect([punch.recipe.course, punch.recipe.vatRate]).toEqual(["boisson", "0.2000"]);
    // Ré-import : tout existe déjà, rien n'est créé deux fois.
    const again = await importRecipes(A.ctx, extractRecipes(table).recipes, { createMissing: false });
    expect(again.created).toEqual([]);
    // Fiche archivée : le nom reste pris, l'aperçu dit pourquoi.
    await setRecipeArchived(A.ctx, r.created[1]!.id, true);
    const plan = await planRecipeImport(A.ctx, extractRecipes(table).recipes, false);
    expect(plan.recipes.find((x) => x.name === "Ti-punch")!.problems.join(" ")).toContain(
      "une fiche archivée porte ce nom",
    );
    await setRecipeArchived(A.ctx, r.created[1]!.id, false);
  });

  it("crée les produits manquants si demandé, prix à compléter", async () => {
    const t = [
      ["Fiche", "Ingrédient", "Quantité", "Unité"],
      ["Mojito", "Menthe fraîche", "6", "g"],
      ["", "Eau gazeuse", "10", "cl"],
    ];
    const plan = await planRecipeImport(A.ctx, extractRecipes(t).recipes, true);
    expect(plan.newProducts).toEqual([
      { name: "Menthe fraîche", unit: "kg" },
      { name: "Eau gazeuse", unit: "L" },
    ]);
    const r = await importRecipes(A.ctx, extractRecipes(t).recipes, { createMissing: true });
    expect([r.created.length, r.productsCreated]).toEqual([1, 2]);
    expect((await getRecipe(A.ctx, r.created[0]!.id))!.cost.totalCost).toBeNull();
  });

  it("préfère le nom exact d'une préparation à un produit qui commence pareil (C03-213)", async () => {
    await createProduct(A.ctx, { name: "Sauce tomate en boîte", unit: "kg", category: "food" });
    await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food" });
    await createProduct(A.ctx, { name: "Beurre demi-sel", unit: "kg", category: "food" });
    const prep = await saveRecipe(A.ctx, null, {
      name: "Fond brun",
      course: "preparation",
      portions: "1",
      yieldQuantity: "1",
      yieldUnit: "L",
      lines: [],
    });
    await setRecipeArchived(A.ctx, prep.id, true);
    const t = [
      ["Fiche", "Portions", "Rendement", "Ingrédient", "Quantité", "Unité"],
      ["Sauce tomate", "1", "2 L", "Sucre", "10", "g"],
      ["Pâtes", "8 à 10", "", "Sauce tomate", "20", "cl"],
      ["Rôti", "4", "", "Fond brun", "10", "cl"],
      ["Tartine", "1", "", "Beurre", "10", "g"],
      ["Salade", "1", "", "Vinaigre de vin", "2", "cl"],
      ["Cocktail", "1", "", "Vermouth rouge", "2", "cl"],
    ];
    const plan = await planRecipeImport(A.ctx, extractRecipes(t).recipes, false);
    const by = Object.fromEntries(plan.recipes.map((r) => [r.name, r]));
    expect(by["Pâtes"]!.lines[0]!.match).toMatchObject({ kind: "file", name: "Sauce tomate" });
    expect(by["Pâtes"]!.problems.join(" ")).toContain("portions « 8 à 10 » illisibles");
    expect(by["Rôti"]!.problems.join(" ")).toContain("est archivée");
    expect(by["Tartine"]!.problems.join(" ")).toContain("plusieurs produits possibles");
    await importRecipes(A.ctx, extractRecipes(t).recipes, { createMissing: true, only: ["Salade", "Cocktail"] });
    const made = (await listItems(A.ctx)).filter((i) => /^(Vinaigre|Vermouth)/.test(i.name));
    expect(made.map((i) => [i.name, i.category]).sort()).toEqual([
      ["Vermouth rouge", "beverage"],
      ["Vinaigre de vin", "food"],
    ]);
  });

  it("catégorie du fichier : reconnue au singulier, et dite quand elle manque à la carte (C03-339)", async () => {
    const t = [
      ["Fiche", "Catégorie", "Ingrédient", "Quantité", "Unité"],
      ["Sirop maison", "dessert", "Sucre", "10", "g"],
      ["Sirop léger", "Spécial brunch", "Sucre", "5", "g"],
    ];
    const plan = await planRecipeImport(A.ctx, extractRecipes(t).recipes, false);
    expect(plan.recipes.map((r) => r.categoryUnknown)).toEqual([undefined, true]);
    const r = await importRecipes(A.ctx, extractRecipes(t).recipes, { createMissing: false });
    const cats = await Promise.all(r.created.map(async (c) => (await getRecipe(A.ctx, c.id))!.recipe.categoryId));
    expect([!!cats[0], cats[1]]).toEqual([true, null]);
  });

  it("fichier trop long : la limite est dite, pas une « erreur technique » (C03-334)", async () => {
    const [f] = extractRecipes(table).recipes;
    await expect(
      planRecipeImport(
        A.ctx,
        Array.from({ length: 301 }, () => f!),
        false,
      ),
    ).rejects.toThrow(RecipeFileError);
  });

  it("préparation du fichier déjà archivée dans le compte : le plat est bloqué dès l'aperçu (CMD-355)", async () => {
    const sucre = (await listItems(A.ctx)).find((i) => i.name === "Sucre")!;
    const old = await saveRecipe(A.ctx, null, {
      name: "Sirop pour baba",
      course: "preparation",
      portions: "1",
      lines: [{ itemId: sucre.id, quantity: "0.1", unit: "kg" }],
    });
    await setRecipeArchived(A.ctx, old.id, true);
    const file = extractRecipes([
      table[0]!,
      ["Sirop pour baba", "1", "", "50", "cl", "Sucre", "100", "g", ""],
      ["Baba au rhum", "1", "", "", "", "Sirop pour baba", "5", "cl", ""],
    ]).recipes;
    const baba = (await planRecipeImport(A.ctx, file, false)).recipes.find((r) => r.name === "Baba au rhum")!;
    expect(baba.status).toBe("blocked");
    expect(baba.problems.join(" ")).toContain("« Sirop pour baba » ne peut pas être importée");
    expect((await importRecipes(A.ctx, file, { createMissing: false })).failed).toEqual([]);
  });

  it("ne voit ni ne touche les produits d'une autre organisation", async () => {
    const plan = await planRecipeImport(B.ctx, extractRecipes(table).recipes, false);
    expect(plan.recipes.every((r) => r.status === "blocked")).toBe(true);
    expect((await listRecipes(B.ctx)).length).toBe(0);
  });

  it("portions illisibles : un seul motif, jamais « absentes du fichier » en plus (C03-342)", async () => {
    const plan = await planRecipeImport(
      A.ctx,
      extractRecipes([
        ["Fiche", "Portions", "Ingrédient", "Quantité", "Unité"],
        ["Flan 342", "zéro", "Sucre", "100", "g"],
        ["Riz 342", "", "Sucre", "100", "g"],
      ]).recipes,
      true,
    );
    const de = (n: string) => plan.recipes.find((r) => r.name === n)!;
    expect(de("Flan 342").portionsAssumed).toBeUndefined();
    expect(de("Flan 342").problems.join()).toContain("illisibles");
    expect(de("Riz 342").portionsAssumed).toBe(true);
  });
});
