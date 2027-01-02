import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { extractText } from "../aides/texte-pdf";
import { planFrom } from "@/lib/recipes/last-plan";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { creditRequestPdf } from "@/lib/services/finance/credit-request-pdf";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  allergenMatrixPdf,
  allergenPosterPdf,
  productionPlanPdf,
  productionSheetPdf,
  recipePdf,
} from "@/lib/services/purchasing/recipe-prints";
import { setAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

/** Tour 107 de l'appli Commande : « Imprimer / PDF » ouvre un vrai document, avec ce que montre la page. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, plat: string, avoir: string;

const read = async (f: { bytes: Uint8Array } | null) => {
  const { text } = await extractText(new Uint8Array(f!.bytes), { mergePages: true });
  return text.replace(/\s+/g, " ");
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Imprime");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Imprime SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  const beurre = await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food" });
  plat = (
    await saveRecipe(A.ctx, null, {
      name: "Purée maison",
      course: "plat",
      portions: "4",
      sellingPriceTtc: "12",
      steps: ["Cuire les pommes de terre", "Ajouter le beurre"],
      allergens: ["lait"],
      lines: [{ itemId: beurre.id, quantity: "0.1", unit: "kg" }],
    } as Parameters<typeof saveRecipe>[2])
  ).id;
  const sup = (await createSupplier(A.ctx, { name: "Primeur fictif" })).id;
  avoir = (
    await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-12-22",
      lines: [{ label: "Tomates", unit: "kg", reason: "abime", quantity: "2", unitPriceHt: "3,20" }],
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("documents ouverts depuis l'appli", () => {
  it("fiche technique : un prix inconnu est dit, jamais compté zéro", async () => {
    const f = await recipePdf(A.ctx, plat, "Imprime");
    expect(f!.fileName).toBe("Fiche technique - Purée maison.pdf");
    const t = await read(f);
    for (const x of ["PURÉE MAISON", "Beurre doux", "100 g", "Donnée manquante", "1 ingrédient sans prix d'achat"])
      expect(t).toContain(x);
    expect(t).not.toContain("0,00 €");
  });

  it("fiches imprimées : un produit non vérifié n'est jamais lu « aucun allergène » (C03-328)", async () => {
    for (const f of [await recipePdf(A.ctx, plat, "Imprime"), await productionSheetPdf(A.ctx, plat, null, "Imprime")]) {
      const t = (await read(f)).replace(/\s+/g, " ");
      expect(t).toMatch(/pas encore vérifiés pour .*Beurre doux/);
      expect(t).not.toContain("Aucun des 14 allergènes");
    }
  });

  it("fiche de fabrication : quantités pour le nombre de portions demandé", async () => {
    const t = await read(await productionSheetPdf(A.ctx, plat, "40", "Imprime"));
    for (const x of ["Pour 40 portions", "recette de base × 10", "1 kg", "2. Ajouter le beurre"])
      expect(t).toContain(x);
    expect(await read(await productionSheetPdf(A.ctx, plat, "beaucoup", "Imprime"))).toContain("Pour 4 portions");
  });

  it("allergènes : un produit non vérifié est écrit « À vérifier »", async () => {
    const t = await read(await allergenMatrixPdf(A.ctx, est));
    for (const x of ["Bistrot fictif", "Purée maison", "À vérifier", "Beurre doux"]) expect(t).toContain(x);
  });

  it("affichette du QR : seulement quand la page des clients est ouverte, avec sa vraie adresse", async () => {
    expect(await allergenPosterPdf(A.ctx, est, "https://altair.paris")).toBeNull();
    const page = await setAllergenPage(A.ctx, est, "activer");
    const t = await read(await allergenPosterPdf(A.ctx, est, "https://altair.paris"));
    expect(t).toContain("Bistrot fictif");
    expect(t.replace(/ /g, "")).toContain(`https://altair.paris/allergenes/${page!.token}`);
    await expect(allergenPosterPdf(B.ctx, est, "https://altair.paris")).rejects.toThrow();
  });

  it("mise en place : couverts lus dans l'adresse, valeurs impossibles écartées", async () => {
    const plan = planFrom(
      new URLSearchParams([
        [`q_${plat}`, "20"],
        ["q_x", "-3"],
        ["e", "5"],
      ]),
    );
    expect(plan).toEqual([{ recipeId: plat, servings: 20 }]);
    const t = await read(await productionPlanPdf(A.ctx, plan, "Imprime"));
    for (const x of ["Purée maison : 20 couverts", "Beurre doux", "500 g"]) expect(t).toContain(x);
  });

  it("demande d'avoir : produit, motif et total", async () => {
    const t = await read(await creditRequestPdf(A.ctx, avoir, "Imprime"));
    for (const x of ["Primeur fictif", "Tomates", "2 kg", "6,40 €"]) expect(t).toContain(x);
  });

  it("rien pour un autre restaurant, ni sans le droit", async () => {
    expect(await recipePdf(B.ctx, plat, "Voisin")).toBeNull();
    expect(await productionSheetPdf(B.ctx, plat, null, "Voisin")).toBeNull();
    expect(await creditRequestPdf(B.ctx, avoir, "Voisin")).toBeNull();
    await expect(allergenMatrixPdf(B.ctx, est)).rejects.toThrow();
    const nobody = { ...A.ctx, role: "employee" as const, permissions: new Set() } as unknown as typeof A.ctx;
    await expect(creditRequestPdf(nobody, avoir, "Imprime")).rejects.toThrow(PermissionDeniedError);
  });
});
