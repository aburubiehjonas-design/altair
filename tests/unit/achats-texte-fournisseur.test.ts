import { describe, expect, it } from "vitest";
import { lineQuantityText, supplierComment, templateNote } from "@/lib/purchasing/order-note";
import { amountInCurrentPack } from "@/lib/purchasing/pack-count";
import { searchRank } from "@/lib/purchasing/product-search";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { unpricedNote } from "@/lib/purchasing/unpriced-note";

describe("Texte lu par le fournisseur", () => {
  it("retire les notes de relecture d'ALTAIR, garde ce que la personne a écrit", () => {
    const auto = `${templateNote("Crèmerie du lundi")}${unpricedNote(["Beurre", "Lait 1.5 %"])}`;
    expect(supplierComment(auto)).toBeNull();
    expect(supplierComment(`${auto} Livrer par la cour.`)).toBe("Livrer par la cour.");
    expect(supplierComment(`Sonner deux fois.${unpricedNote(["Beurre"])}`)).toBe("Sonner deux fois.");
    expect(supplierComment("Livrer avant 9 h.\nMerci")).toBe("Livrer avant 9 h.\nMerci");
    expect(supplierComment(null)).toBeNull();
  });

  it("accorde les quantités", () => {
    const l = { packs: "2.0000", packLabel: "Carton", packSize: "6.0000", quantity: "12" };
    expect(lineQuantityText(l, "bouteille")).toBe("2 cartons de 6 bouteilles");
    expect(lineQuantityText({ ...l, packs: null }, "kg")).toBe("12 kg");
    expect(lineQuantityText({ ...l, packs: null, quantity: "3" }, "bouteille")).toBe("3 bouteilles");
  });
});

describe("Recherche d'un produit dans un formulaire", () => {
  it("ignore accents, casse, œ et ordre des mots", () => {
    const items = ["Œufs plein air", "Crème fraîche 30 %", "Bœuf haché"].map((name) => ({ name }));
    const names = (q: string) => filterProducts(items, q).map((i) => i.name);
    expect(names("oeuf")).toEqual(["Œufs plein air", "Bœuf haché"].filter((n) => /œuf/i.test(n)));
    expect(names("FRAICHE creme")).toEqual(["Crème fraîche 30 %"]);
    expect(names("  ")).toHaveLength(3);
    expect(names("saumon")).toEqual([]);
  });

  it("comprend le pluriel tapé et l'apostrophe de l'iPhone, et montre le plus proche d'abord (appli Commande, tour 51)", () => {
    const items = ["Café au lait", "Caillait", "Huile d'olive", "Lait entier", "Tomate cerise"].map((name) => ({
      name,
    }));
    const names = (q: string) => filterProducts(items, q).map((i) => i.name);
    expect(names("tomates")).toEqual(["Tomate cerise"]);
    expect(names("huile d\u2019olive")).toEqual(["Huile d'olive"]);
    expect(names("lait")).toEqual(["Lait entier", "Café au lait", "Caillait"]);
    expect(searchRank("Tomate cerise", null, "Tomates")).toBe(1);
    expect(searchRank("Riz basmati", null, "ri")).toBe(0);
    expect(searchRank("Noix", null, "noix")).toBe(0);
  });
});

describe("Quantité d'un brouillon dont le colis a changé", () => {
  const amount = (l: { packs: string | null; packSize: string | null; quantity: string }, size: string | null) =>
    amountInCurrentPack(l, size).toString();
  it("garde la quantité commandée, arrondie au colis du jour", () => {
    expect(amount({ packs: "2.0000", packSize: "6.0000", quantity: "12" }, "6")).toBe("2");
    expect(amount({ packs: null, packSize: null, quantity: "24.0000" }, "12")).toBe("2");
    expect(amount({ packs: "4.0000", packSize: "6.0000", quantity: "24" }, "12.0000")).toBe("2");
    expect(amount({ packs: "3.0000", packSize: "6.0000", quantity: "18" }, "12")).toBe("2");
    expect(amount({ packs: "3.0000", packSize: "6.0000", quantity: "18" }, null)).toBe("18");
  });
});
