import { describe, expect, it } from "vitest";
import { extractFreeLines, extractInventoryRows } from "@/lib/imports/inventory-file";
import { extractPriceRows, fractionCell, parsePriceCell } from "@/lib/imports/price-list";
import { extractRecipes, parseNumberCell } from "@/lib/imports/recipe-file";

/** C03-300 : fichiers tels que les restaurants et les fournisseurs les écrivent vraiment. */
const table = (...lines: string[]) => lines.map((l) => l.split(";"));

describe("Inventaire : titres et cases du terrain", () => {
  const counted = (header: string, row = "Beurre;12;8") => {
    const f = extractInventoryRows(table(header, row));
    return [f.columns.quantity, f.rows[0]!.quantity, f.rows[0]!.unit];
  };
  it("le comptage passe avant le stock du logiciel", () => {
    expect(counted("Produit;Stock;Compté")).toEqual(["Compté", "8", null]);
    expect(counted("Produit;Stock théorique;Quantité comptée")).toEqual(["Quantité comptée", "8", null]);
    expect(counted("Produit;Quantité;Écart")).toEqual(["Quantité", "12", null]);
  });
  it("reconnaît les titres courants, jamais un stock minimum ni une quantité par colis", () => {
    for (const h of ["Qté réelle", "Stock physique", "Stock final", "Stock actuel", "Quantités", "Inventaire"])
      expect(counted(`Nom du produit;${h};Unité`, "Beurre;12;kg")).toEqual([h, "12", "kg"]);
    expect(counted("Libellé article;Quantité (kg);Prix d'achat HT")).toEqual(["Quantité (kg)", "12", "kg"]);
    for (const h of ["Stock mini", "Qté par colis", "Unité de stock", "Valeur stock"])
      expect(() => counted(`Produit;${h};x`)).toThrow(/En-tête introuvable/);
  });
  it("laisse les totaux et les titres répétés, lit les fractions", () => {
    const f = extractInventoryRows(
      table(
        "Produit;Quantité;Unité",
        "Riz;1/2;kg",
        "Sel;1 1/2;kg",
        "Total;250;",
        "Produit;Quantité;Unité",
        "Eau;12.;L",
      ),
    );
    expect(f.rows.map((r) => [r.line, r.name, r.quantity])).toEqual([
      [2, "Riz", "0.5"],
      [3, "Sel", "1.5"],
      [6, "Eau", "12"],
    ]);
    expect(extractFreeLines("Lait 1L x 12\nTél 01 42 33 44 55\nSous-total 12").rows.map((r) => r.name)).toEqual([
      "Lait 1L",
    ]);
  });
  it("une date ou un calibre n'est pas une fraction", () => {
    expect(["½", "1½ kg", "3/4 L", "1/2/2026", "5/6 kg", "4/2", "12"].map(fractionCell)).toEqual([
      "0,5",
      "1,5 kg",
      "0,75 L",
      "1/2/2026",
      "5/6 kg",
      "4/2",
      "12",
    ]);
  });
});

describe("Mercuriale : titres et cases du terrain", () => {
  it("lit les prix annotés, jamais un prix TTC ou à peu près", () => {
    expect(["12,50*", "12,50 (promo)", "12,50 € H.T.", "12,50 euros", "12,-", "1'234.50"].map(parsePriceCell)).toEqual([
      "12.5",
      "12.5",
      "12.5",
      "12.5",
      "12",
      "1234.5",
    ]);
    expect(["12,50 TTC", "env. 12", "12 (les 6)", "-3", "nous consulter"].map(parsePriceCell)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
  const read = (header: string, row: string) => {
    const f = extractPriceRows(table(header, row));
    return [f.columns.price, f.rows[0]!.price, f.rows[0]!.unit];
  };
  it("reconnaît PUHT et P.A. HT, et prend l'année la plus récente", () => {
    expect(read("Produit;PUHT", "Beurre;12")).toEqual(["PUHT", "12", null]);
    expect(read("Produit;P.A. HT", "Beurre;12")).toEqual(["P.A. HT", "12", null]);
    expect(read("Produit;Tarif 2025;Tarif 2026", "Beurre;12;13")).toEqual(["Tarif 2026", "13", null]);
    expect(read("Produit;Tarif 2026;Tarif 2025", "Beurre;13;12")).toEqual(["Tarif 2026", "13", null]);
  });
  it("un « Prix colis » n'est jamais le prix du kilo", () => {
    expect(read("Produit;Prix colis;Unité", "Beurre;24;kg")).toEqual(["Prix colis", "24", "colis"]);
    expect(read("Produit;Prix carton HT", "Beurre;24")).toEqual(["Prix carton HT", "24", "carton"]);
    expect(read("Produit;Prix colis;Unité", "Beurre;24;Sac 25 kg")[2]).toBe("Sac 25 kg");
    expect(read("Produit;Prix (kg ou colis);Unité", "Beurre;24;kg")[2]).toBe("kg");
    expect(read("Produit;Prix", "Beurre;12,50 € le kg")).toEqual(["Prix", "12.5", "kg"]);
  });
});

describe("Fiches techniques : titres et cases du terrain", () => {
  it("lit fractions, milliers et titres au pluriel", () => {
    expect(["1/2", "1.500,5", "1,234.5", "0,250"].map(parseNumberCell)).toEqual(["0.5", "1500.5", "1234.5", "0.250"]);
    const f = extractRecipes(table("Plat;Désignation;Quantités;Unité", "Tarte;Beurre;1/4;kg", ";Ail;1 gousse;"));
    expect(f.recipes[0]!.lines.map((l) => [l.ingredient, l.quantity, l.problem])).toEqual([
      ["Beurre", "0.25", null],
      ["Ail", null, "unité « gousse » inconnue (L, cl, ml, kg, g, pièce…)"],
    ]);
  });
  it("le prix d'achat des ingrédients ne devient pas le prix de vente du plat", () => {
    const lines = ["Tarte;Beurre;250;g;8", ";Farine;500;g;1,20"];
    expect(extractRecipes(table("Plat;Ingrédient;Qté;Unité;Prix", ...lines)).recipes[0]!.sellingPriceTtc).toBeNull();
    expect(
      extractRecipes(table("Plat;Ingrédient;Qté;Unité;Prix", "Tarte;Beurre;250;g;12", ";Farine;500;g;")).recipes[0]!
        .sellingPriceTtc,
    ).toBe("12");
  });
});
