import { describe, expect, it } from "vitest";
import { CATEGORY_PRESETS, familyVisual, missingCategoryPresets } from "@/lib/purchasing/family-settings";
import { familyIconName } from "@/lib/purchasing/product-images";
import { lirePage } from "../lire-page";

/**
 * Régression du 13/12/2026 (porteur : « dans Mercuriales on ne voit plus les catégories à déplacer, modifier, supprimer,
 * changer les icônes ») : le crayon n'apparaissait qu'avec au moins deux catégories visibles ET le droit stock.manage.
 */
describe("bouton Catégories de Mercuriales (v0.419)", () => {
  const page = lirePage("src/app/(app)/achats/mercuriales/page.tsx");
  it("toujours affiché pour qui gère les achats, même avec une seule catégorie", () => {
    expect(page).toContain("(families.length > 1 || canEditCategories)");
    expect(page).toMatch(/canEditCategories = canImport \|\| canDelete/);
    expect(page).toMatch(/\{canEditCategories && \(\s*<Link\s+href="\/achats\/mercuriales\/categories"/);
    expect(page).toMatch(/Catégories\s*<\/Link>/);
  });
});

describe("noms touchables au téléphone et sur tablette (C03-209, contrôle UX de nuit du 25/12)", () => {
  const page = lirePage("src/app/(app)/achats/mercuriales/page.tsx");
  it("20 px de texte et deux marges de 12 px : 44 px ; « N offres » a sa propre cible", () => {
    expect(page).toMatch(/NAME_TAP = "[^"]*relative block -my-3 py-3"/);
    for (const mark of ["data-product-link", "data-offer-link"])
      expect(page).toMatch(new RegExp(`\\$\\{NAME_TAP\\}[^>]*\\s${mark}`));
    expect(page).toMatch(/min-h-11[^>]*data-phone-offers-link/);
  });
});

describe("petits liens des achats (C03-358)", () => {
  it.each([
    ["src/app/(app)/achats/controle/order-cards.tsx", "Voir la photo"],
    ["src/app/(app)/achats/avoirs/[id]/demande-suivi.tsx", "Ou l&apos;enregistrer comme pièce"],
    ["src/app/(app)/fournisseurs/[id]/mercuriale.tsx", "Chercher dans la mercuriale"],
  ])("%s : au moins 32 px à toucher", (file, text) => {
    const code = lirePage(file);
    expect(code.slice(0, code.indexOf(text)).split("<Link").at(-1)).toContain("inline-block py-2");
  });
});

describe("catégories proposées (v0.419)", () => {
  it("Vins et champagne et Consommables sont proposés, avec leur propre icône", () => {
    expect(CATEGORY_PRESETS).toContain("Vins et champagne");
    expect(CATEGORY_PRESETS).toContain("Consommables");
    expect(familyIconName("Vins et champagne")).toBe("bottle-with-popping-cork");
    expect(familyIconName("Consommables")).toBe("roll-of-paper");
    expect(familyVisual("Consommables")).toBe("/produits/roll-of-paper.webp");
    expect(familyIconName("Boissons")).toBe("categorie-boissons");
  });
  it("ne propose pas une catégorie déjà présente, même écrite autrement", () => {
    const missing = missingCategoryPresets(["Boissons", "vins et champagnes", "consommable", "Épicerie"]);
    expect(missing).not.toContain("Boissons");
    expect(missing).not.toContain("Vins et champagne");
    expect(missing).not.toContain("Consommables");
    expect(missing).not.toContain("Épicerie");
    expect(missing).toContain("Crèmerie");
    expect(missingCategoryPresets([])).toEqual([...CATEGORY_PRESETS]);
  });
});
