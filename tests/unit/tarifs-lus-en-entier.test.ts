import { expect, it } from "vitest";
import { extractPriceRows, notPurchasePrice, parsePriceCell } from "@/lib/imports/price-list";

/**
 * Mises en page de tarifs fournisseurs, toutes fictives, relues ligne par ligne : ce que ALTAIR en comprend est écrit en entier
 * dans `textes/tarifs-lus.txt`. Un changement voulu : `npx vitest run <ce fichier> --update`, puis relire l'écart.
 */
const TARIFS: Record<string, string> = {
  simple: "Référence;Désignation;Unité;Prix HT\nA1;Farine T55;kg;1,20\nA2;Beurre doux;kg;9,80",
  "titre au-dessus":
    "Maison Exemple;;;\nTarif au 01/01/2027;;;\nRéf.;Libellé;Cond.;PU HT\n100;Tomates;colis 6 kg;12,00\n101;Oeufs;plateau de 30;7,50",
  rayons: "Produit;Unité;Prix\nLÉGUMES;;\nCarottes;kg;1,10\nPoireaux;botte;2,30\nFRUITS;;\nPommes;kg;2,05",
  "ttc et ht": "Produit;Prix TTC;Prix HT\nEau;1,06;1,00\nVin;12,00;10,00",
  "ttc seul": "Produit;Prix TTC\nEau;1,06",
  "titre double": "Produit;Prix;\n;TTC;HT\nEau;1,06;1,00",
  "cote a cote": "Produit;Prix;;Produit;Prix\nAil;5,00;;Oignon;1,50\nSel;0,80;;Poivre;18,00",
  "prix avec unite":
    "Produit;Prix HT\nSaumon;18,50 €/kg\nCitrons;0,35 € pièce\nHuile;12,00 €/5 L\nCrème;4,20 € le litre",
  "prix au kg": "Produit;Prix HT / kg\nBoeuf;14,90\nVeau;19,00 €",
  "prix au colis": "Produit;Conditionnement;Prix colis\nEau;6 x 1,5 L;3,60\nCanettes;24 x 33 cl;12,00",
  grammes: "Produit;Conditionnement;Prix HT\nSafran;1 g;8,00\nThym;250 g;3,00\nPoivre;1.500 g;30,00",
  contenance: "Produit;Contenance;Prix HT\nVodka;70 cl;12,60\nSirop;1 L;4,00\nVinaigre;5 L;6,00",
  pieces:
    "Produit;Unité;Prix HT\nPain;pièce;0,25\nPain lot;x10;2,50\nPain sac;sac de 50;10,00\nPain douzaine;douzaine;3,00",
  milliers: "Produit;Prix HT\nTruffe;1 234,50\nCaviar;1.850,00\nHomard;2 400",
  "virgule anglaise": "Item;Price\nTruffle;1,234.50\nSalt;0.90",
  points: "Produit;Prix HT\nSel;0.90\nPoivre;18.5\nCumin;12",
  "zero et absent": "Produit;Prix HT\nHuîtres;0,00\nTurbot;nous consulter\nSole;\nBar;17,00",
  total: "Produit;Prix HT\nAil;5,00\nTotal;5,00\nTOTAL HT;5,00",
  "titres repetes": "Produit;Unité;Prix HT\nAil;kg;5,00\nProduit;Unité;Prix HT\nSel;kg;0,80",
  annees: "Produit;Prix 2025;Prix 2026\nAil;4,50;5,00",
  mois: "Produit;Prix décembre;Prix janvier\nAil;4,50;5,00",
  semaine: "Produit;Prix S51;Prix S52\nAil;4,50;5,00",
  remise: "Produit;Prix brut;Remise;Prix net HT\nAil;6,00;10 %;5,40",
  "ancien prix": "Produit;Ancien prix;Nouveau prix\nAil;6,00;5,40",
  evolution: "Produit;Évolution prix;Prix HT\nAil;+3 %;5,40",
  "code et description": "Article;Description;Prix HT\nA12;Farine T55;1,20\nB7;Sel fin;0,80",
  "article nom": "Article;Description;Prix HT\nFarine;Sac T55;1,20\nSel;Fin iodé;0,80",
  ean: "EAN;Produit;PCB;Prix unitaire HT\n3012345678901;Chips;12;1,15",
  tva: "Produit;TVA;PU HT\nEau;5,5;0,50\nVin;20;9,00",
  "pu et montant": "Produit;Quantité;PU HT;Montant HT\nAil;3;5,00;15,00",
  "unite de prix": "Produit;Unité de prix;Prix HT\nAil;kg;5,00\nCitron;pièce;0,40",
  bouteille:
    "Produit;Unité;Prix HT\nChampagne;bouteille;24,00\nChampagne carton;carton de 6;144,00\nMagnum;1,5 L;50,00",
  fut: "Produit;Unité;Prix HT\nBière;fût 30 L;95,00\nCidre;fût;60,00",
  "prix ht colle": "Produit;PUHT\nAil;5,00",
  "ht seul": "Produit;HT;TTC\nAil;5,00;5,28",
  suisse: "Produit;Prix HT\nTruffe;1'234,50\nSel;12,-",
  signe: "Produit;Prix HT\nAil;5,00 € HT\nSel;0,80 EUR\nPoivre;18 euros *",
  negatif: "Produit;Prix HT\nConsigne;-3,00\nAil;5,00",
  scientifique: "Produit;Prix HT\nAil;5E0\nSel;8E-1",
  "kilo dans le nom": "Produit;Prix HT\nFarine 25 kg;18,00\nHuile 5L;12,00",
  demi: "Produit;Conditionnement;Prix HT\nJambon;1/2 pièce;30,00\nMeule;1/4;80,00",
  palier: "Produit;Prix 1-4 colis;Prix 5-10 colis\nEau;4,00;3,60",
  "prix unite 2":
    "Produit;Prix HT\nCitrons;0,35 € pièce\nBoeuf;14,90€ kg\nSafran;8,00 € les 100 g\nLait;1,10 EUR L\nThé;4,00 € net\nVin;9,00 € HT\nEau;12,00 € 5 L\nPain;2,00 € promo",
  "titre kg et piece": "Produit;Prix HT / kg\nCitrons;0,35 € pièce\nBoeuf;14,90",
};

const read = (text: string) => extractPriceRows(text.split("\n").map((l) => l.split(";")));

it("garde la lecture entière de chaque mise en page", async () => {
  const out: string[] = [];
  for (const [title, text] of Object.entries(TARIFS)) {
    out.push(`== ${title}`);
    try {
      const { columns, rows } = read(text);
      out.push(
        `colonnes : ${[columns.ref, columns.name, columns.price, columns.unit].map((c) => c ?? "-").join(" | ")}`,
      );
      for (const { line, place, ref, name, unit, price, rawPrice, vat } of rows)
        out.push(
          [place ?? `ligne ${line}`, ref, name, unit, price, `« ${rawPrice} »`, ...(vat ? [`TVA ${vat}`] : [])]
            .map((v) => v ?? "-")
            .join(" | "),
        );
    } catch (error) {
      out.push(`refus : ${(error as Error).message}`);
    }
  }
  await expect(out.join("\n") + "\n").toMatchFileSnapshot("textes/tarifs-lus.txt");
});

it("lit l'unité écrite après le prix sans barre (C12-399)", () => {
  const { rows } = read(
    "Produit;Conditionnement;Prix HT\nCitrons;Colis 40;0,35 € pièce\nSafran;;8,00 € les 100 g\nVin;Carton 6 x 75 cl;24,00 € carton\nThé;;4,00 € net HT\nPain;;2,00 € promo",
  );
  expect(rows.map((r) => [r.name, r.price, r.unit])).toEqual([
    ["Citrons", "0.35", "pièce"],
    ["Safran", "8", "100 g"],
    ["Vin", "24", "Carton 6 x 75 cl"],
    ["Thé", "4", null],
    ["Pain", null, null],
  ]);
  expect(["5,00 € TTC", "net", "HT", "5,00 net", "1.234,50 € HT net"].map(parsePriceCell)).toEqual([
    null,
    null,
    null,
    "5",
    "1234.5",
  ]);
});

it("l'unité écrite avec le prix passe avant celle du titre de la colonne (C12-399)", () => {
  const { rows } = read("Produit;Prix HT / kg\nCitrons;0,35 € pièce\nBoeuf;14,90");
  expect(rows.map((r) => [r.price, r.unit])).toEqual([
    ["0.35", "pièce"],
    ["14.9", "kg"],
  ]);
});

it("« 1.500 g » d'une colonne en milliers vaut un kilo et demi, « 1.500 kg » reste un kilo et demi (C12-400)", () => {
  const units = (title: string, cells: string[]) =>
    read(`Produit;${title};Prix HT\n${cells.map((c, i) => `P${i};${c};3,00`).join("\n")}`).rows.map((r) => r.unit);
  expect(units("Conditionnement", ["250 g", "1.500 g"])).toEqual(["250 g", "1500 g"]);
  expect(units("Unité", ["250 g", "1.500 g"])).toEqual(["250 g", "1500 g"]);
  // Toute la colonne en milliers ; un logiciel qui écrit « 150.000 g » donne, lui, des grammes à trois décimales.
  expect(units("Conditionnement", ["1.500 g", "2.500 g"])).toEqual(["1500 g", "2500 g"]);
  expect(units("Conditionnement", ["1.500 g", "150.000 g"])).toEqual(["1.500 g", "150.000 g"]);
  expect(units("Conditionnement", ["1.500 kg", "2.5 kg"])).toEqual(["1.500 kg", "2.5 kg"]);
});

it("reconnaît une colonne qui n'est pas un prix d'achat HT (C12-401)", () => {
  const dits = ["Prix TTC", "PU T.T.C.", "PRIXTTC", "Prix public", "Prix de vente conseillé", "Tarif TTC €"];
  const surs = [
    "Prix HT",
    "PUHT",
    "P.U. H.T.",
    "Prix",
    "Tarif 2027",
    "Prix public HT",
    "Prix HT (TTC sur demande)",
    "Prix achat",
    null,
  ];
  expect(dits.filter((t) => !notPurchasePrice(t))).toEqual([]);
  expect(surs.filter(notPurchasePrice)).toEqual([]);
});
