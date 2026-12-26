import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import {
  allergenMatrix,
  getAllergenPage,
  haccpAllergens,
  clearPublicAllergensCache,
  publicAllergenMenu as publicAllergenMenuCached,
  setAllergenPage,
  setAllergenPageDishes,
} from "@/lib/services/haccp/allergen-matrix";
import { readDossier } from "@/lib/services/haccp/haccp-dossier-lecture";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// La page publique garde son calcul 60 s (HACCP-10) : ces tests relisent toujours la donnée du moment.
const publicAllergenMenu = (token: string) => {
  clearPublicAllergensCache();
  return publicAllergenMenuCached(token);
};

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, selId: string, farineId: string, beurreId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Allergenes");
  B = await makeTenant("Voisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "All SAS" })).id,
      name: "Bistrot",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  const farine = await createProduct(A.ctx, {
    name: "Farine T55",
    unit: "kg",
    category: "food",
    allergens: ["gluten"],
  });
  const beurre = await createProduct(A.ctx, {
    name: "Beurre",
    unit: "kg",
    category: "food",
    allergens: ["lait"],
    allergenTraces: ["fruits_coque"],
  });
  const sel = await createProduct(A.ctx, { name: "Sel", unit: "kg", category: "food" });
  selId = sel.id;
  farineId = farine.id;
  beurreId = beurre.id;
  const pate = await saveRecipe(A.ctx, null, {
    name: "Pâte brisée",
    course: "preparation",
    portions: "1",
    lines: [
      { itemId: farine.id, quantity: "0.2", unit: "kg" },
      { itemId: beurre.id, quantity: "0.1", unit: "kg" },
    ],
  });
  await saveRecipe(A.ctx, null, {
    name: "Tarte salée",
    course: "plat",
    portions: "6",
    sellingPriceTtc: "14",
    lines: [
      { subRecipeId: pate.id, quantity: "1", unit: "portion" },
      { itemId: sel.id, quantity: "0.01", unit: "kg" },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("matrice des allergènes", () => {
  it("calcule les allergènes à travers les sous-recettes et signale les produits non renseignés", async () => {
    const { dishes } = await allergenMatrix(A.ctx);
    expect(dishes.map((d) => d.name)).toEqual(["Tarte salée"]);
    expect(dishes[0]).toMatchObject({
      contains: ["gluten", "lait"],
      traces: ["fruits_coque"],
      undeclared: ["Beurre", "Farine T55", "Sel"],
    });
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
  it("sécurité du client : un plat dont un ingrédient n'est pas vérifié n'est jamais présenté sans allergène", async () => {
    const p = await setAllergenPage(A.ctx, est, "activer");
    const before = await publicAllergenMenu(p!.token);
    expect(before?.dishes[0]).toMatchObject({ name: "Tarte salée", unverified: true });
    // Vérification faite sur l'étiquette : le sel n'a aucun allergène.
    const v = await updateProduct(A.ctx, selId, { name: "Sel", unit: "kg", category: "food", allergensVerified: true });
    expect(v.allergensVerifiedAt).not.toBeNull();
    expect(v.allergensVerifiedBy).toBe(A.ctx.userId);
    // Un produit avec un allergène coché mais non vérifié laisse le plat « à vérifier » (la liste peut être incomplète).
    expect((await allergenMatrix(A.ctx)).dishes[0]!.undeclared).toEqual(["Beurre", "Farine T55"]);
    // C03-266 : les mêmes produits, avec de quoi ouvrir leur fiche. Rien de tel sur la page des clients.
    const { toVerify } = await allergenMatrix(A.ctx);
    expect(toVerify.map((i) => i.name)).toEqual(["Beurre", "Farine T55"]);
    expect(new Set(toVerify.map((i) => i.id)).size).toBe(2);
    expect((await publicAllergenMenu(p!.token))?.dishes[0]).toMatchObject({ unverified: true });
    await updateProduct(A.ctx, farineId, {
      name: "Farine T55",
      unit: "kg",
      category: "food",
      allergens: ["gluten"],
      allergensVerified: true,
    });
    await updateProduct(A.ctx, beurreId, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      allergens: ["lait"],
      allergenTraces: ["fruits_coque"],
      allergensVerified: true,
    });
    expect((await allergenMatrix(A.ctx)).dishes[0]).toMatchObject({
      contains: ["gluten", "lait"],
      traces: ["fruits_coque"],
      undeclared: [],
    });
    expect((await publicAllergenMenu(p!.token))?.dishes[0]).toMatchObject({ unverified: false });
    // Un changement d'allergènes sans nouvelle vérification annule la vérification.
    const c = await updateProduct(A.ctx, selId, {
      name: "Sel",
      unit: "kg",
      category: "food",
      allergenTraces: ["celeri"],
    });
    expect(c.allergensVerifiedAt).toBeNull();
    // Le retour à « aucun allergène » sans vérification redevient « à vérifier ».
    await updateProduct(A.ctx, selId, { name: "Sel", unit: "kg", category: "food" });
    expect((await publicAllergenMenu(p!.token))?.dishes[0]).toMatchObject({ unverified: true });
  });
  it("droits et isolation", async () => {
    await expect(setAllergenPage({ ...A.ctx, role: "staff" }, est, "activer")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(setAllergenPage(B.ctx, est, "activer")).rejects.toThrow();
    expect((await allergenMatrix(B.ctx)).dishes).toHaveLength(0);
    void estB;
  });
  it("HACCP (v0.383) : l'équipe voit les allergènes sans accès aux fiches techniques", async () => {
    const staff = { ...A.ctx, role: "staff" as const };
    await expect(allergenMatrix(staff)).rejects.toBeInstanceOf(PermissionDeniedError);
    const { dishes } = await haccpAllergens(staff);
    expect(dishes.map((d) => d.name)).toEqual(["Tarte salée"]);
    await expect(haccpAllergens({ ...A.ctx, role: "rh" as const })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await haccpAllergens(B.ctx)).dishes).toHaveLength(0);
  });
  it("un plat dont la fiche n'a aucun ingrédient est signalé, jamais « sans allergène »", async () => {
    await saveRecipe(A.ctx, null, {
      name: "Assiette du marché",
      course: "plat",
      portions: "1",
      sellingPriceTtc: "12",
      lines: [],
    });
    const d = (await haccpAllergens(A.ctx)).dishes.find((x) => x.name === "Assiette du marché")!;
    expect(d).toMatchObject({
      contains: [],
      traces: [],
      undeclared: ["Assiette du marché (fiche technique sans ingrédient)"],
    });
    const p = await setAllergenPage(A.ctx, est, "activer");
    expect((await publicAllergenMenu(p!.token))?.dishes.find((x) => x.name === "Assiette du marché")).toMatchObject({
      unverified: true,
    });
  });
  it("C01-098 : un plat sans prix de vente est nommé à l'équipe, jamais passé sous silence", async () => {
    await saveRecipe(A.ctx, null, { name: "Suggestion du soir", course: "plat", portions: "1", lines: [] });
    const r = await haccpAllergens(A.ctx);
    expect(r.unpriced).toEqual(["Suggestion du soir"]);
    expect(r.dishes.map((d) => d.name)).not.toContain("Suggestion du soir");
  });
  it("le dossier HACCP contient la rubrique allergènes et compte les plats à compléter", async () => {
    const all = (await haccpAllergens(A.ctx)).dishes;
    const r = await haccpDossier(A.ctx, est, { from: "2026-12-01", to: "2026-12-13" });
    expect(r.allergens).toEqual({ dishes: all.length, toComplete: all.filter((d) => d.undeclared.length).length });
    expect(r.allergens.toComplete).toBeGreaterThan(0);
  });
});

describe("HACCP-10 : page publique gardée 60 s", () => {
  it("deux scans rapprochés donnent la même carte ; une correction s'affiche aussitôt (A-20)", async () => {
    const p = await setAllergenPage(A.ctx, est, "activer");
    const first = await publicAllergenMenu(p!.token);
    const again = await publicAllergenMenuCached(p!.token);
    expect(again?.dishes).toEqual(first?.dishes);
    expect(first?.dishes.find((d) => d.name === "Tarte salée")).toMatchObject({ unverified: true });
    await updateProduct(A.ctx, selId, { name: "Sel fin", unit: "kg", category: "food", allergensVerified: true });
    const second = await publicAllergenMenuCached(p!.token);
    expect(second?.dishes.find((d) => d.name === "Tarte salée")).toMatchObject({ unverified: false });
    expect(second?.establishmentName).toBe(first?.establishmentName);
  });
});

// Audit 60 métiers A-20 (v0.561) : chaque établissement ne montre que les plats qu'il sert.
describe("A-20 : plats de la page par établissement", () => {
  it("un plat décoché disparaît de la page de cet établissement seulement", async () => {
    const p = await setAllergenPage(A.ctx, est, "activer");
    const all = (await allergenMatrix(A.ctx)).dishes;
    const tarte = all.find((d) => d.name === "Tarte salée")!;
    const est2 = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "All Deux SAS" })).id,
        name: "Bistrot 2",
      })
    ).id;
    await expect(setAllergenPageDishes(A.ctx, est2, [tarte.id])).rejects.toThrow(/Activez/);
    await expect(setAllergenPageDishes({ ...A.ctx, role: "staff" }, est, [])).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(setAllergenPageDishes(B.ctx, est, [])).rejects.toThrow();
    // C01-164 : l'écran ne montrait que la tarte ; les autres plats, ajoutés depuis, ne sont pas masqués.
    await setAllergenPageDishes(A.ctx, est, [tarte.id], undefined, [tarte.id]);
    expect((await publicAllergenMenuCached(p!.token))?.dishes).toHaveLength(all.length);
    await setAllergenPageDishes(A.ctx, est, [tarte.id]);
    expect((await publicAllergenMenuCached(p!.token))?.dishes.map((d) => d.name)).toEqual(["Tarte salée"]);
    const pB = await setAllergenPage(A.ctx, est2, "activer");
    expect((await publicAllergenMenuCached(pB!.token))?.dishes).toHaveLength(all.length);
    // K-580 : l'écran HACCP de l'équipe suit la carte de l'établissement ; l'autre établissement garde toute la carte.
    expect((await haccpAllergens(A.ctx, est)).dishes.map((d) => d.name)).toEqual(["Tarte salée"]);
    expect((await haccpAllergens(A.ctx, est2)).dishes).toHaveLength(all.length);
    expect((await haccpAllergens(A.ctx)).dishes).toHaveLength(all.length);
    await expect(haccpAllergens(B.ctx, est)).rejects.toThrow();
    // C01-299 : le dossier de contrôle liste la carte de l'établissement, pas celle de toute la société.
    const mois = { from: "2026-12-01", to: "2026-12-31" };
    const dossier = async (e: string) =>
      (await readDossier(A.ctx, e, mois, new Date("2026-12-14T15:00:00Z"), db, 1000)).allergens.dishes;
    expect((await dossier(est)).map((d) => d.name)).toEqual(["Tarte salée"]);
    expect(await dossier(est2)).toHaveLength(all.length);
    // Un plat déjà masqué et absent de l'écran reste masqué.
    await setAllergenPageDishes(A.ctx, est, [tarte.id], undefined, [tarte.id]);
    expect((await publicAllergenMenuCached(p!.token))?.dishes.map((d) => d.name)).toEqual(["Tarte salée"]);
    await setAllergenPageDishes(
      A.ctx,
      est,
      all.map((d) => d.id),
    );
    expect((await publicAllergenMenuCached(p!.token))?.dishes).toHaveLength(all.length);
  });
});
