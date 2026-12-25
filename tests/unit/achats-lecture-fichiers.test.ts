import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { extractInventoryRows, parseQuantityCell } from "@/lib/imports/inventory-file";
import { extractPriceRows } from "@/lib/imports/price-list";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { extractRecipes, parseNumberCell, readRecipeFile } from "@/lib/imports/recipe-file";
import { parseFranco, parseOrderRule, readPackaging, suppliersFromTable } from "@/lib/imports/supplier-file";
import { legalTitle } from "@/lib/services/purchasing/orders-envoi";
import { parseProductLine } from "@/lib/ocr/delivery-note-text";
import { looksLikeProduct } from "@/lib/stock/invoice-line-pricing";

/** Audit 360°, chantier 03, tour 10 : fichiers fictifs écrits comme les vrais (mercuriale, inventaire, fiches, fournisseurs). */
const row = (head: string[], cells: string[]) => extractPriceRows([head, cells]).rows[0]!;

describe("mercuriale Excel ou CSV : la bonne colonne", () => {
  it.each([
    [
      ["Désignation", "Prix public HT", "Remise", "Prix net HT"],
      ["Beurre", "10,00", "20", "8,00"],
    ],
    [
      ["Désignation", "Prix de vente conseillé", "Prix d'achat"],
      ["Beurre", "18,00", "8,00"],
    ],
    [
      ["Désignation", "Prix", "Prix remisé"],
      ["Beurre", "10,00", "8,00"],
    ],
    [
      ["Désignation", "Date tarif", "Tarif"],
      ["Beurre", "01/12/2026", "8,00"],
    ],
    [
      ["Désignation", "Évolution prix", "Prix"],
      ["Beurre", "2,5", "8,00"],
    ],
    [
      ["Désignation", "Unité prix", "Prix"],
      ["Beurre", "kg", "8,00"],
    ],
  ])("prix payé dans %j", (head, cells) => {
    expect(row(head, cells)).toMatchObject({ name: "Beurre", price: "8" });
  });
  it("la famille ou le fournisseur ne remplace ni la référence ni le produit", () => {
    expect(
      row(
        ["Code famille", "Référence", "Libellé famille", "Désignation", "Prix"],
        ["F1", "R9", "Crèmerie", "Beurre", "8"],
      ),
    ).toMatchObject({ ref: "R9", name: "Beurre" });
    expect(row(["Nom fournisseur", "Désignation", "Prix"], ["Alpha", "Beurre", "8"]).name).toBe("Beurre");
    expect(row(["Code famille", "Désignation", "Prix"], ["F1", "Beurre", "8"]).ref).toBeNull();
    // Seule colonne disponible : elle est gardée.
    expect(row(["Code fournisseur", "Prix"], ["A12", "8"]).ref).toBe("A12");
  });
});

describe("inventaire et fiches : nombres écrits par Excel", () => {
  it("0,012 enregistré « 1.2E-2 » n'est pas lu 1,2", () => {
    expect(parseQuantityCell("1.2E-2")).toBe("0.012");
    expect(parseQuantityCell("1.5E3")).toBe("1500");
    expect(parseNumberCell("1.2E-2")).toBe("0.012");
    expect(parseNumberCell("0.30000000000000004")).toBe("0.3");
    expect(
      extractInventoryRows([
        ["Produit", "Quantité"],
        ["Safran", "5.0E-3"],
      ]).rows[0]!.quantity,
    ).toBe("0.005");
  });
  it("une date n'est pas une quantité", () => {
    expect(parseQuantityCell("12/12/2026")).toBeNull();
    expect(parseQuantityCell("2026-12-24")).toBeNull();
    expect(parseQuantityCell("12 kg")).toBe("12");
  });
  it("une perte au format « 20 % » d'Excel (0.2) reste 20 %", () => {
    const s = (t: string) => `<c t="inlineStr"><is><t>${t}</t></is></c>`;
    const file = zipSync({
      "xl/styles.xml": strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/></cellXfs></styleSheet>'),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet><sheetData><row r="1">${["Fiche", "Ingrédient", "Quantité", "Unité", "Perte %"].map(s).join("")}</row>` +
          `<row r="2">${s("Purée")}${s("Pomme de terre")}<c><v>2.2</v></c>${s("kg")}<c s="1"><v>0.2</v></c></row></sheetData></worksheet>`,
      ),
    });
    expect(readRecipeFile("fiches.xlsx", file).recipes[0]!.lines[0]).toMatchObject({
      quantity: "2.2",
      wastePct: "20",
      problem: null,
    });
  });
  it("un prix d'achat ou un prix HT ne devient pas le prix de vente TTC ; une quantité nulle est signalée", () => {
    const read = (head: string) =>
      extractRecipes([
        ["Fiche", head, "Ingrédient", "Quantité", "Unité"],
        ["Purée", "2,10", "Pomme", "0,0", "kg"],
      ]).recipes[0]!;
    expect(read("Prix d'achat").sellingPriceTtc).toBeNull();
    expect(read("Prix de vente HT").sellingPriceTtc).toBeNull();
    expect(read("Prix de vente TTC").sellingPriceTtc).toBe("2.10");
    expect(read("Prix").lines[0]!.problem).toMatch(/illisible/);
  });
});

describe("liste de fournisseurs", () => {
  it("garde le nom entier, le zéro de tête et le franco", () => {
    const [a, b] = suppliersFromTable([
      ["Nom", "Code postal", "Téléphone", "Franco"],
      ["Grossiste - IDF", "6000", "612345678", "1.500 €"],
      ["Boisson - Cave Alpha", "75011", "01 02 03 04 05", "150"],
    ]);
    expect(a).toMatchObject({
      name: "Grossiste - IDF",
      postalCode: "06000",
      phone: "0612345678",
      minOrderHt: "1500.00",
    });
    expect(b).toMatchObject({ name: "Cave Alpha", family: "Boisson", postalCode: "75011", minOrderHt: "150.00" });
  });
  it("« 24 h » est la fin du jour, « 30 kg » reste un texte", () => {
    expect(parseOrderRule("A/B · 24 h").orderCutoff).toBe("23:59");
    expect(parseOrderRule("A/B · 0 h").orderCutoff).toBe("00:00");
    expect(parseFranco("30 kg")).toEqual({ minOrderHt: null, text: "30 kg" });
  });
  it.each([
    ["Colis 6x1L", "L", "6.0000"],
    ["Carton 12x75cl", "L", "9.0000"],
    ["Caisse 6 x 2,5 kg", "kg", "15.0000"],
    ["Colis x6l", "L", "6.0000"],
    ["Boite 4/4", "pièce", null],
  ])("contenu de « %s »", (label, unit, packSize) => {
    expect(readPackaging(label, null, "")).toMatchObject({ unit, packSize });
  });
});

describe("bon de livraison, photo de mercuriale et factures", () => {
  it("code article tout en chiffres, quantité en tête", () => {
    expect(parseProductLine("12345 Tomate grappe 5 kg 3,20 16,00")).toMatchObject({
      reference: "12345",
      label: "Tomate grappe",
      quantity: "5",
      unitPriceHt: "3.2",
    });
    expect(parseProductLine("10 Salade batavia 1,20 12,00")).toMatchObject({ label: "Salade batavia", quantity: "10" });
    expect(parseProductLine("2 colis Eau plate 6,00 12,00")).toMatchObject({ label: "Eau plate", unit: "colis" });
    expect(parseProductLine("75011 Paris 12 avenue")).toBeNull();
    expect(priceRowsFromText("4521 Beurre doux 250g 2,50").rows[0]).toMatchObject({ ref: "4521", price: "2.50" });
  });
  it("« Saumon frais » est un produit, « Frais de port » non", () => {
    for (const l of ["Saumon frais", "Fruits frais de saison", "Port-Salut 2kg", "Chèvre frais"])
      expect(looksLikeProduct(l), l).toBe(true);
    for (const l of ["Frais de port", "Frais fixes", "Participation frais de livraison", "Port", "Transport"])
      expect(looksLikeProduct(l), l).toBe(false);
  });
});

describe("bon de commande", () => {
  it("n'écrit pas deux fois la forme juridique", () => {
    expect(legalTitle("Alpha SAS", "SAS")).toBe("Alpha SAS");
    expect(legalTitle("Alpha S.A.S.", "SAS")).toBe("Alpha S.A.S.");
    expect(legalTitle("Alpha", "SARL")).toBe("Alpha SARL");
    expect(legalTitle("Sasha", "SAS")).toBe("Sasha SAS");
    expect(legalTitle(null, "SAS")).toBe("");
  });
});
