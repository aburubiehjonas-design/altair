import { describe, expect, it } from "vitest";
import { extractPriceRows } from "@/lib/imports/price-list";
import { priceRowsFromText } from "@/lib/imports/price-list-text";
import { fileVat, fileVatColumn, guessVat } from "@/lib/purchasing/import-vat";

const FOOD = "0.0550",
  FULL = "0.2000";

// Demande de Jonas du 25/12/2026, avec son tableau « TVA applicable aux achats fournisseurs ».
describe("TVA d'après la famille du produit", () => {
  it.each([
    ["Viandes et volailles", FOOD],
    ["Poissons et fruits de mer", FOOD],
    ["Fruits et légumes", FOOD],
    ["Produits laitiers", FOOD],
    ["Crèmerie", FOOD],
    ["Épicerie salée", FOOD],
    ["Café et thé", FOOD],
    ["Eaux minérales et sodas en bouteille", FOOD],
    ["Bières, vins et spiritueux", FULL],
    ["Vins et champagne", FULL],
    ["Vaisselle et verrerie", FULL],
    ["Couverts et ustensiles", FULL],
    ["Emballages alimentaires", FULL],
    ["Cure-dents et pailles", FULL],
    ["Hygiène et entretien", FULL],
    ["Consommables", FULL],
    ["Matériel de cuisine", FULL],
    ["Vêtements professionnels", FULL],
    ["Mobilier", FULL],
  ])("%s", (family, rate) => {
    expect(guessVat({ name: "Référence 1234", family })).toBe(rate);
    expect(guessVat({ name: "Référence 1234", supplierFamily: family })).toBe(rate);
  });
  it("produit inconnu, sans famille ni fournisseur parlant : à choisir, jamais 20 % d'office", () => {
    expect(guessVat({ name: "Référence 1234" })).toBeNull();
    expect(
      guessVat({ name: "Référence 1234", family: "Divers", supplierFamily: "Divers", category: "food" }),
    ).toBeNull();
  });
});

describe("TVA d'après le nom, sans famille", () => {
  it.each([
    "Tomate grappe",
    "Filet de poulet",
    "Saumon frais",
    "Barquette de fraises 500 g",
    "Pommes de terre paille",
    "Vinaigre de vin rouge",
    "Moutarde de Bourgogne",
    "Escargots de Bourgogne",
    "Eau de table 1 L verre",
    "Fût Coca-Cola 20 L",
    "Bière sans alcool 33 cl",
    "Sirop de menthe",
    "Café en grains",
    "Chocolat noir 70 %",
    "Bonbons de chocolat",
    "Biscuits au chocolat au lait",
    "Caviar d'aubergine",
    "Nougat glacé",
    "Crème liquide 35 %",
    "Citron confit",
    "Rouleau de printemps",
    "Crème de marrons",
    "Pain au levain et raisins",
    "Crème de mangue",
    "Fleurs comestibles",
    "Gélatine feuilles",
    "Bœuf bourguignon",
    "Croquettes de poisson",
  ])("%s : 5,5 %%", (name) => expect(guessVat({ name })).toBe(FOOD));
  it.each([
    "Merlot 75 cl",
    "Heineken 33 cl",
    "Eau-de-vie de poire",
    "Crème de cassis",
    "Liquide vaisselle citron",
    "Verre à vin 35 cl",
    "Cuillère à café inox",
    "Serviettes en papier",
    "Boîte à pizza 33 cm",
    "Barquette alu 500 ml",
    "Cure-dents",
    "Gobelet carton café",
    "Tablette lave-vaisselle",
    "Papier cuisson",
    "Chocolat au lait 35 %",
    "Chocolat de couverture blanc",
    "Bonbons assortis",
    "Margarine 1 kg",
    "Caviar osciètre 50 g",
    "Marrons glacés",
    "Fraise Tagada",
    "Crème pour les mains",
    "Huile moteur",
    "Côtes du Rhône",
    "Saint-Émilion 2020",
    "Limoncello",
    "Cidre brut",
    "Alcool à brûler",
  ])("%s : 20 %%", (name) => expect(guessVat({ name })).toBe(FULL));
  it("le nom l'emporte dans une famille ou chez un fournisseur mélangés", () => {
    expect(guessVat({ name: "Coca-Cola 33 cl", family: "Boissons" })).toBe(FOOD);
    expect(guessVat({ name: "Côtes du Rhône 75 cl", family: "Boissons" })).toBe(FULL);
    expect(guessVat({ name: "Bière sans alcool", family: "Bières" })).toBe(FOOD);
    expect(guessVat({ name: "Margarine", family: "Crèmerie" })).toBe(FULL);
    expect(guessVat({ name: "Vin blanc cuisine", family: "Épicerie" })).toBe(FULL);
    expect(guessVat({ name: "Fraise Tagada", family: "Épicerie sucrée" })).toBe(FULL);
    expect(guessVat({ name: "Film étirable 300 m", supplierFamily: "Boucherie" })).toBe(FULL);
    expect(guessVat({ name: "Tomate cerise", supplierFamily: "Hygiène et entretien" })).toBe(FOOD);
  });
});

describe("Taux écrit dans le fichier", () => {
  it.each([
    ["5,5", FOOD],
    ["5,50 %", FOOD],
    ["5.5000000000000007E-2", FOOD],
    ["0.055", FOOD],
    ["TVA 20", FULL],
    ["5,5 % TVA", FOOD],
    ["TVA à 20 %", FULL],
    ["0.2", FULL],
    ["10", "0.1000"],
    ["1", null],
    ["2", null],
    ["A", null],
    ["22", null],
    ["0,2 %", null],
    ["", null],
  ])("%s", (raw, rate) => expect(fileVat(raw)).toBe(rate));
  it("une colonne de zéros n'exonère rien", () => {
    expect(fileVatColumn(["0", "0", ""])).toEqual([null, null, null]);
    expect(fileVatColumn(["0", "5,5"])).toEqual(["0.0000", FOOD]);
    expect(fileVatColumn(["0 %"])).toEqual(["0.0000"]);
  });
});

describe("Colonne TVA d'une mercuriale", () => {
  const rates = (h: string) =>
    extractPriceRows([
      ["Désignation", h, "Prix HT"],
      ["Beurre", "5.5", "8.4"],
      ["Vin", "20", "6"],
    ]).rows.map((r) => [r.price, r.vat ?? null]);
  it.each(["TVA", "Taux de TVA", "% TVA", "TVA (%)"])("Excel : « %s » lue", (h) =>
    expect(rates(h)).toEqual([
      ["8.4", FOOD],
      ["6", FULL],
    ]),
  );
  it.each(["Montant TVA", "Code TVA"])("Excel : « %s » n'est pas un taux", (h) =>
    expect(rates(h)).toEqual([
      ["8.4", null],
      ["6", null],
    ]),
  );
  const read = (t: string) => priceRowsFromText(t).rows.map((r) => [r.price, r.vat ?? null]);
  it("photo ou PDF : le taux en fin de ligne n'est plus pris pour le prix", () => {
    expect(
      read("Désignation  Unité  Prix HT  TVA\nBEU01  Beurre doux  kg  8,49  5,50\nVIN02  Merlot rouge  6,20  20,00\n"),
    ).toEqual([
      ["8.49", FOOD],
      ["6.20", FULL],
    ]);
    expect(read("Désignation  Prix  TVA\nBeurre doux  8,49 €  5,50 %\nTomate grappe  2,35 €  TVA 5,5 %")).toEqual([
      ["8.49", FOOD],
      ["2.35", FOOD],
    ]);
  });
  it("photo ou PDF : une remise ou un vrai prix à 5,50 reste ce qu'il est", () => {
    expect(read("Beurre doux  8,49  10 %\nCrème 35 %  5,50")).toEqual([
      ["8.49", null],
      ["5.50", null],
    ]);
  });
});
