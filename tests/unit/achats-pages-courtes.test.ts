import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit 360° Achats, tour 19 : pages longues au téléphone. Rien n'est retiré, les répétitions sont regroupées.
const read = (p: string) => readFileSync(p, "utf8");

describe("Achats au téléphone : pages plus courtes", () => {
  it("contrôle des commandes : deux documents absents dans un seul cadre, et toujours séparés sur grand écran (C03-174)", () => {
    const s = read("src/app/(app)/achats/controle/order-cards.tsx");
    expect(s).toContain("data-both-missing");
    expect(s).toContain("`${DOC} max-md:hidden`");
    // Un seul cadre pour la commande et ses deux documents absents (C03-202), qui dit toujours ce qui manque.
    expect(s).toContain('md:hidden" data-both-missing');
    expect(s.match(/<div className=\{doc\}>/g)).toHaveLength(3);
    expect(s).toMatch(/Donnée manquante :/);
  });
  it("seuils : unité dite une fois à côté du nom, et dans chaque case sur grand écran (C03-175)", () => {
    const s = read("src/app/(app)/stocks/product-forms.tsx");
    expect(s).toContain('<span className="ml-2 text-xs text-muted md:hidden">en {r.unit}</span>');
    expect(s.match(/compact \? "" : "max-md:hidden"/g)).toHaveLength(2);
  });
  it("comparatif : un fournisseur jamais comparé n'affiche pas « 0 € » d'économies (C03-224)", () => {
    const s = read("src/app/(app)/achats/comparatif/vue-fournisseurs.tsx");
    expect(s).toMatch(/: r\.compared \? \(\s*<span className="text-success">0 €<\/span>\s*\) : \(\s*"—"/);
  });
  it("formulaires repliés au téléphone seulement, le filtre reste ouvert quand il sert (C03-225)", () => {
    expect(read("src/app/(app)/achats/reglages/page.tsx").match(/<PhoneFold /g)).toHaveLength(2);
    expect(read("src/app/(app)/achats/controle/page.tsx")).toContain(
      "open={!scope.defaulted || !!supplierId || !!scope.error}",
    );
  });
  it("catégories des fiches : ordre et suppression derrière un bouton au téléphone, toujours là ailleurs (C03-225)", () => {
    const s = read("src/app/(app)/menus/categories/category-editor.tsx");
    expect(s).toContain('!ranger && "max-sm:hidden"');
    expect(s).toContain("data-categories-ranger");
  });
  it("fiche produit : formulaires repliés au téléphone, la fiche s'ouvre d'elle-même quand le prix manque (C03-226)", () => {
    const s = read("src/app/(app)/stocks/produits/[id]/page.tsx");
    const fiche = read("src/app/(app)/stocks/produits/[id]/fiche.tsx");
    expect(fiche).toContain('label="Voir et modifier la fiche"');
    // Le prix manque, ou l'on vient cocher les allergènes depuis la matrice (C03-266).
    expect(fiche).toContain("open={openAllergens || (!item.catalogPriceHt && !priced)}");
    expect(s).toContain("priced={!!r?.price}");
    expect(s).toContain('openAllergens={sp.allergenes === "1"}');
    expect(s).toContain('<PhoneFold label="Remplir la déclaration">');
  });
});

it("la famille changée ailleurs sur la page est reprise par la fiche (C03-241)", () => {
  // Gardée telle quelle, l'ancienne famille repartait avec « Enregistrer le produit ».
  expect(read("src/components/ui/family-select.tsx")).toMatch(/useChanged\(defaultValue \?\? ""\)\) setValue\(/);
});

it("tableau de bord : sans aucun achat un an avant, « Donnée manquante » est dit une fois par liste (C03-247)", () => {
  const s = read("src/app/(app)/achats/tableau-de-bord/page.tsx");
  // Une seule ligne connue suffit à garder la comparaison sur chacune.
  expect(s).toContain("rows.every((r) => r.previous === null)");
  expect(s.match(/<NoLastYear \/>/g)).toHaveLength(2);
});

it("téléphone et tablette : photo du produit à côté de ses boutons, commande contrôlée sur une ligne (C03-245, C03-246)", () => {
  expect(read("src/app/(app)/stocks/produits/[id]/product-photo.tsx")).toContain("max-xl:flex max-xl:items-center");
  expect(read("src/app/(app)/achats/controle/order-cards.tsx")).toContain("md:justify-between");
});

it("comparatif : le franco se lit comme dans Fournisseurs, bouteilles et litres compris (C03-248)", () => {
  // Un minimum en bouteilles s'affichait « donnée manquante », et « Sans franco » d'un côté valait un manque de l'autre.
  const s = read("src/app/(app)/achats/comparatif/vue-fournisseurs.tsx");
  expect(s).toContain("francoOf(sup)");
  expect(s).not.toContain("sup.minOrderHt");
});

it("rotation : sans aucun produit calculé, « Donnée manquante » et jamais 0 stock dormant (C03-249)", () => {
  const s = read("src/app/(app)/stocks/rotation/page.tsx");
  expect(s).toContain("rienCalcule ? <Manque /> : dormant");
  expect(s).toMatch(/rienCalcule \? \(?\s*<Manque \/>\s*\)? : \(?\s*surstock/);
});
