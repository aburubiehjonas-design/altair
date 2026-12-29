import { describe, expect, it } from "vitest";
import {
  cleanFamilyName,
  familyVisual,
  moveFamily,
  orderFamilies,
  type FamilySettings,
} from "@/lib/purchasing/family-settings";
import { imageSize } from "@/lib/services/purchasing/purchase-families";
import { testPng } from "../fixtures/png";

const set = (o: Record<string, Partial<FamilySettings[string]>>): FamilySettings =>
  Object.fromEntries(
    Object.entries(o).map(([k, v]) => [
      k,
      { id: "00000000-0000-4000-8000-000000000001", family: k, position: null, icon: null, imageVersion: null, ...v },
    ]),
  );

describe("catégories du restaurant (v0.356)", () => {
  it("ordre : rangées d'abord, puis alphabétique, « Autres » à la fin", () => {
    const s = set({ boissons: { position: 1 }, cremerie: { position: 0 } });
    expect(orderFamilies(["Autres", "Boulangerie", "Boissons", "Charcuterie", "Crèmerie"], s)).toEqual([
      "Crèmerie",
      "Boissons",
      "Boulangerie",
      "Charcuterie",
      "Autres",
    ]);
    expect(orderFamilies(["Charcuterie", "Boissons"], null)).toEqual(["Boissons", "Charcuterie"]);
  });

  it("déplace à gauche et à droite, rien au bord", () => {
    expect(moveFamily(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveFamily(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
    expect(moveFamily(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveFamily(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });

  it("vignette : image importée, sinon icône choisie, sinon automatique", () => {
    expect(familyVisual("Boissons", set({ boissons: { imageVersion: "12" } }))).toMatch(
      /^\/achats\/mercuriales\/categories\/image\/.+\?v=12$/,
    );
    expect(familyVisual("Boissons", set({ boissons: { icon: "baguette-bread" } }))).toBe(
      "/produits/baguette-bread.webp",
    );
    expect(familyVisual("Boissons", null)).toBe("/produits/categories/boissons.webp");
    expect(familyVisual("Boissons", null, { boissons: "ice" })).toBe("/produits/categories/boissons.webp");
    expect(familyVisual("Snacking", null, { snacking: "ice" })).toBe("/produits/ice.webp");
    expect(familyVisual("Boissons", set({ boissons: { icon: "categorie-desserts" } }))).toBe(
      "/produits/categories/desserts.webp",
    );
  });

  it("nom nettoyé et taille d'image lue dans l'en-tête", () => {
    expect(cleanFamilyName("  vins   rouges ")).toBe("Vins rouges");
    expect(cleanFamilyName("   ")).toBeNull();
    expect(imageSize(testPng(128, 128))).toEqual({ width: 128, height: 128 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
