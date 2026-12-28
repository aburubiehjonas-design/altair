/** Catalogue tenu à la main (tour 245, CMD-384) : « Prix unitaire HT », « Tarif », « Produit »… sont lus, pas seulement « Prix HT ». */
import { describe, expect, it } from "vitest";
import { articlesFromPlainTable, readCatalogueFiles } from "@/lib/imports/supplier-file";

const csv = (t: string) => ({ name: "f.csv", bytes: new TextEncoder().encode(t) });
const lire = (t: string) =>
  readCatalogueFiles([csv(t)]).articles.map((a) => [
    a.supplierLabel,
    a.name,
    a.unit,
    Number(a.unitPriceHt),
    a.packSize,
  ]);

describe("Tableau d'articles tenu à la main", () => {
  it.each(["Prix unitaire HT", "PU HT", "Prix d'achat", "Tarif", "Prix"])("lit la colonne « %s »", (prix) => {
    expect(
      lire(`Fournisseur;Référence;Désignation;Unité;${prix}\nPrimeur;P1;Tomate;kg;2,40\nCave;;Cidre;Bouteille;3`),
    ).toEqual([
      ["Primeur", "Tomate", "kg", 2.4, null],
      ["Cave", "Cidre", "bouteille", 3, null],
    ]);
  });

  it("ramène le prix d'un colis à l'unité, et garde le prix au kilo dit par le titre", () => {
    expect(lire("Fournisseur;Produit;Conditionnement;Prix\nPrimeur;Oignon;Sac 5 kg;10")).toEqual([
      ["Primeur", "Oignon", "kg", 2, "5.0000"],
    ]);
    expect(lire("Fournisseur;Produit;Prix au kg\nPrimeur;Oignon;2")).toEqual([["Primeur", "Oignon", "kg", 2, null]]);
  });

  it("relit la mercuriale de tous les fournisseurs exportée par ALTAIR", () => {
    expect(
      lire(
        "Produit;Fournisseur;Contenu;Unité;Prix HT;Prix comparé HT\nHuile;Épicerie A;6;L;19,20;3,20\nSel;Épicerie B;1;kg;2;2",
      ),
    ).toEqual([
      ["Épicerie A", "Huile", "L", 3.2, "6.0000"],
      ["Épicerie B", "Sel", "kg", 2, null],
    ]);
  });

  it("ne prend pas le prix d'un colis pour celui du litre quand l'export porte aussi une désignation (CMD-385)", () => {
    const t =
      "Fournisseur;Référence;Désignation;Produit;Catégorie;Prix HT;Contenu;Unité;TVA;Prix comparé HT\nÉpicerie A;H6;Huile bidon 6 L;Huile;Épicerie;19,20;6;L;5,5 %;3,20";
    const [a] = readCatalogueFiles([csv(t)]).articles;
    expect(a).toMatchObject({ name: "Huile", ref: "H6", unit: "L", packSize: "6.0000", family: "Épicerie" });
    expect([Number(a!.unitPriceHt), Number(a!.packPriceHt)]).toEqual([3.2, 19.2]);
  });

  // CA03-24 : 54 € le carton de 360 devenait 54 € la pièce.
  const COMPTES: [string, number][] = [
    ["360 pièces", 360],
    ["Plateau de 30", 30],
    ["Lot de 12", 12],
    ["24 canettes", 24],
    ["x24", 24],
    ["Douzaine", 12],
    ["2 douzaines", 24],
    ["12/carton", 12],
  ];
  const TITRES = [
    "Conditionnement;Prix unitaire HT",
    "Conditionnement;Tarif",
    "Conditionnement;Prix colis",
    "Conditionnement;Prix HT",
    "Unité;Tarif",
  ];
  it.each(COMPTES)("ramène à la pièce le prix de « %s », quel que soit le titre du prix", (cond, n) => {
    for (const t of TITRES)
      expect([t, lire(`Fournisseur;Désignation;${t}\nPomona;Article;${cond};54,00`)]).toEqual([
        t,
        [["Pomona", "Article", "pièce", 54 / n, `${n}.0000`]],
      ]);
    // « Unité : Colis » : la colonne « Conditionnement » dit ce qu'il contient.
    expect(lire(`Fournisseur;Désignation;Unité;Conditionnement;Prix\nPomona;Article;Colis;${cond};54`)).toEqual([
      ["Pomona", "Article", "pièce", 54 / n, `${n}.0000`],
    ]);
  });

  it("garde le prix au kilo quand la colonne « Unité » le dit, et lit le poids du colis", () => {
    const t = "Fournisseur;Désignation;Unité;Conditionnement;Prix\nPomona;Article;";
    expect(lire(`${t}kg;Sac 25 kg;0,90`)).toEqual([["Pomona", "Article", "kg", 0.9, null]]);
    expect(lire(`${t}Colis;Sac 25 kg;22,50`)).toEqual([["Pomona", "Article", "kg", 0.9, "25.0000"]]);
  });

  it("garde un prix au colis quand le contenu n'est pas écrit", () => {
    for (const t of ["Unité;Prix", "Conditionnement;Tarif"])
      expect(lire(`Fournisseur;Désignation;${t}\nPomona;Article;Colis;54`)).toEqual([
        ["Pomona", "Article", "colis", 54, null],
      ]);
  });

  it("refuse un prix TTC au lieu de le prendre pour un prix d'achat", () => {
    expect(() => lire("Fournisseur;Produit;Prix TTC\nPrimeur;Oignon;2")).toThrow(/n'est pas un prix d'achat HT/);
  });

  it("laisse une liste de fournisseurs être une liste de fournisseurs", () => {
    expect(
      articlesFromPlainTable([
        ["Fournisseur", "Référence client"],
        ["Primeur", "C1"],
      ]),
    ).toEqual([]);
    expect(
      articlesFromPlainTable([
        ["Fournisseur", "Code tarif"],
        ["Primeur", "C1"],
      ]),
    ).toEqual([]);
    const f = readCatalogueFiles([csv("Fournisseur;E-mail;Franco\nPrimeur;a@exemple.fr;150")]);
    expect([f.suppliers.length, f.articles.length, f.suppliers[0]!.minOrderHt]).toEqual([1, 0, "150.00"]);
  });
});
