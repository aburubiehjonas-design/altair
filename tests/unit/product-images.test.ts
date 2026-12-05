import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCT_ICONS, productIcon, productImage } from "@/lib/purchasing/product-images";

describe("image automatique des produits", () => {
  it.each([
    ["Tomates grappe", "tomato"], ["Tomate cerise", "tomato"], ["Carottes fanes", "carrot"], ["Pommes de terre Agata", "potato"],
    ["Patate douce", "roasted-sweet-potato"], ["Gingembre frais", "ginger-root"], ["Gin Bombay 70 cl", "tumbler-glass"],
    ["Laitue", "green-salad"], ["Lait entier 1 L", "glass-of-milk"], ["Carpaccio de bœuf", "cut-of-meat"], ["Egrene de boeuf", "cut-of-meat"],
    ["Œufs frais x30", "egg"], ["Saumon fumé", "fish"], ["Crevettes roses", "shrimp"], ["Champagne brut", "bottle-with-popping-cork"],
    ["Bière blonde fût 30 L", "beer-mug"], ["Coca-Cola 33 cl", "cup-with-straw"], ["Eau minérale Evian", "potable-water"],
    ["Citron jaune", "lemon"], ["Mozzarella di bufala", "cheese-wedge"], ["Baguette tradition", "baguette-bread"],
    ["Huile d'olive vierge extra", "jar"], ["Gousse d'ail", "garlic"], ["Essuie-tout", "roll-of-paper"], ["Glaçons", "ice"],
  ])("%s → %s", (name, icon) => { expect(productIcon(name)).toBe(icon); });

  it("se rabat sur la famille puis la catégorie, jamais sans image", () => {
    expect(productIcon("Réf. 4471", "Fruits rouges")).toBe("blueberries");
    expect(productIcon("Réf. 4471", null, "beverage")).toBe("beverage-box");
    expect(productIcon("Réf. 4471")).toBe("takeout-box");
    expect(productImage("Tomates")).toBe("/produits/tomato.svg");
  });

  it("chaque illustration utilisée existe dans public/produits", () => {
    for (const icon of PRODUCT_ICONS) expect(existsSync(join(process.cwd(), "public", "produits", `${icon}.svg`)), icon).toBe(true);
  });
});
