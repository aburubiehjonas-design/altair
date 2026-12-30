import { expect, it } from "vitest";
import * as I from "@/lib/imports/inventory-file";
import { extractPriceRows } from "@/lib/imports/price-list";
import * as P from "@/lib/imports/price-list-text";
import * as R from "@/lib/imports/recipe-file";
import * as V from "@/lib/imports/sales-csv";
import * as C from "@/lib/imports/sales-csv-v2-commun";
import * as F from "@/lib/imports/setup-files";
import * as S from "@/lib/imports/supplier-file";

/**
 * Les autres lecteurs de fichiers (fournisseurs, articles, inventaire, recettes, salariés, ventes) : chaque écriture fictive et ce
 * que ALTAIR en comprend, relus un par un, sont dans `textes/fichiers-lus.txt`. « refus » est un message montré à la personne.
 * Un changement voulu : `npx vitest run <ce fichier> --update`, puis relire l'écart.
 */
const T = (s: string) => s.split("\n").map((l) => l.split(";"));
const plain = (_: string, v: unknown) => (v === null || (Array.isArray(v) && !v.length) ? undefined : v);

it("garde ce que chaque lecteur comprend", async () => {
  const out: string[] = [];
  const say = (f: () => unknown) => {
    try {
      return JSON.stringify(f(), plain) ?? "rien";
    } catch (e) {
      return `refus : ${(e as Error).message}`;
    }
  };
  const go = (title: string, f: () => unknown) => {
    out.push(`== ${title}`);
    const read = say(f);
    if (read.startsWith("[{")) for (const x of JSON.parse(read) as unknown[]) out.push(JSON.stringify(x));
    else out.push(read);
  };
  const each = (title: string, f: (raw: string) => unknown, cells: string[]) => {
    out.push(`== ${title}`);
    for (const x of cells) out.push(`« ${x.replace(/\n/g, " / ")} » → ${say(() => f(x))}`);
  };

  each("jours livraison", S.parseDeliveryDays, [
    "lundi, mercredi",
    "lun-mer-ven",
    "du lundi au vendredi",
    "tous les jours",
    "L M M J V",
    "mardi et jeudi",
    "sauf dimanche",
    "tous les jours sauf lundi",
    "Lu/Je",
    "vendredi au mardi",
    "7j/7",
    "lun à sam",
    "1;3;5",
    "du mar. au sam.",
    "sur demande",
    "lundi au jeudi et samedi",
    "LMMJV",
    "week-end",
  ]);
  each("délai", S.parseLeadTime, [
    "24h",
    "48 h",
    "J+1",
    "2 jours",
    "A pour B",
    "1 semaine",
    "J",
    "le lendemain",
    "24/48h",
    "3",
    "sous 72 heures",
    "10 jours ouvrés",
    "jour même",
    "2 à 3 jours",
  ]);
  each("règle commande", S.parseOrderRule, [
    "J+1 avant 16h",
    "la veille avant 11h30",
    "avant 22h pour le lendemain",
    "48h",
    "J-2 avant midi",
    "avant minuit",
    "A pour C avant 12:00",
    "avant 18h",
    "24h avant 10 h",
  ]);
  each("franco", S.parseFranco, [
    "150 €",
    "150€ HT",
    "franco 200",
    "6 bouteilles",
    "1 500,00 €",
    "aucun",
    "0",
    "100 kg",
    "150 € ou 12 bouteilles",
    "Franco dès 250 euros",
    "300 HT",
    "1.200 €",
    "60 L",
  ]);
  each(
    "base",
    (x) => {
      const r = S.baseQuantity(x);
      return r && [r.unit, r.qty.toFixed()];
    },
    [
      "1 kg",
      "500 g",
      "6 x 1 L",
      "75 cl",
      "12",
      "pièce",
      "carton de 6",
      "2,5 kg",
      "10x100g",
      "33cl",
      "douzaine",
      "1/2 kg",
      "lot de 3 x 400 g",
    ],
  );
  each(
    "conditionnement",
    (x) => {
      const r = S.readPackaging(x, null, "x");
      return [r.unit, r.packLabel, r.packSize];
    },
    [
      "Carton 6 x 75 cl",
      "Sac 25 kg",
      "Barquette 500 g",
      "Plateau de 30",
      "Carton de 24",
      "Seau 5L",
      "Fût 30L",
      "Bidon 5 l",
      "Botte",
      "Pièce",
      "Colis 10 kg",
      "Pack 6x1,5L",
      "Boîte 4/4",
      "Boîte 1 kg",
      "Caisse 12 bouteilles",
      "Filet 5kg",
      "Poche 1.5 kg",
      "Bouteille 1L",
      "Magnum 1,5 L",
      "Rouleau 50 m",
    ],
  );
  go("fournisseurs simple", () =>
    S.suppliersFromTable(
      T(
        "Nom;Email;Téléphone;SIRET;Franco;Jours de livraison;Délai;Adresse;Code postal;Ville;Contact;Famille;Notes\nPrimeur Exemple;commande@primeur.example;01 23 45 67 89;12345678900012;150 €;lundi, jeudi;24h;1 rue des Essais;75001;Paris;Mme Test;Fruits & Légumes;appeler avant\nSans rien;;;;;;;;;;;;\n;x@y.example;;;;;;;;;;;",
      ),
    ),
  );
  go("fournisseurs doublon", () => S.suppliersFromTable(T("Fournisseur;Mail\nCave;a@c.example\ncave ;b@c.example")));
  go("articles simple", () =>
    S.articlesFromPlainTable(
      T(
        "Fournisseur;Référence;Produit;Catégorie;Conditionnement;Prix HT;TVA\nCave;V1;Vin rouge;Vins;Carton 6 x 75 cl;30,00;20\nCave;V2;Vin blanc;Vins;Bouteille 75 cl;6,00;20 %\nPrimeur;L1;Tomates;Légumes;Colis 6 kg;12,00;5,5\nPrimeur;L2;Salade;Légumes;Pièce;0,90;5,5\nPrimeur;L3;Oeufs;Frais;Plateau de 30;7,50;5,5\nEpicier;E1;Sel;Épicerie;Colis;8,00;5,5",
      ),
    ),
  );
  go("planning", () =>
    S.suppliersFromPlanning(
      T(
        "Fournisseur;Commande;Franco;Lun;Mar;Mer;Jeu;Ven;Sam;Dim;Remarque\nPrimeur;A/B · 21 h;150 €;x;;x;;x;;;\nCave;A/C;6 bouteilles;;x;;;;;;caisses consignées",
      ),
    ),
  );
  go("inventaire", () =>
    I.extractInventoryRows(
      T(
        "Référence;Produit;Unité;Quantité;Prix\nA1;Farine;kg;12,5;1,20\nA2;Oeufs;pièce;1.200;0,25\nA3;Lait;L;;1,10\nA4;Beurre;kg;0;9,80\nA5;Sel;kg;-2;0,8\nA6;Vin;bouteille;1 250;6,00\nTotal;;;;",
      ),
    ),
  );
  go("inventaire g", () =>
    I.extractInventoryRows(
      T("Produit;Stock\nSafran;250 g\nPoivre;1.500 g\nHuile;2 bidons\nEau;3 x 6\nPain;1/2\nThé;~4"),
    ),
  );
  each("ligne libre", (x) => I.extractFreeLines(x).rows ?? I.extractFreeLines(x), [
    "Farine 12 kg",
    "12 kg farine",
    "Tomates : 3,5 kg",
    "6 bouteilles Bordeaux 2019",
    "Coca 33cl 24",
    "Coca 33cl x 24",
    "3 Champagne brut",
    "Lait 2L : 6",
    "Oeufs - 120",
    "Sel",
  ]);
  each("quantité", I.parseQuantityCell, [
    "12,5",
    "1 200",
    "1.200",
    "0",
    "-3",
    "1/2",
    "2½",
    "abc",
    "3 kg",
    "1,2,3",
    "12.50",
    "1 1/2",
  ]);
  go("recettes", () => {
    const r = R.extractRecipes(
      T(
        "Recette;Portions;Prix TTC;Ingrédient;Quantité;Unité\nSoupe;4;8,50;Oignon;500;g\n;;;Beurre;0,05;kg\n;;;Bouillon;1,5;L\nTarte;8;6,00;Pommes;1,2;kg\nTarte;;;Farine;250;g",
      ),
    );
    return [r];
  });
  each("unité recette", R.normalizeUnit, [
    "g",
    "grammes",
    "KG",
    "cl",
    "litre",
    "c. à s.",
    "cuillère à café",
    "pincée",
    "botte",
    "pièce",
    "pcs",
    "gousses",
    "tranche",
    "ml",
    "QS",
  ]);
  each("nombre recette", R.parseNumberCell, ["1,5", "1/2", "½", "1 1/2", "250g", "1.500", "0", "-1", "QS", "3 à 4"]);
  each("date", F.parseFrDate, [
    "01/02/2027",
    "1/2/27",
    "2027-02-01",
    "31/02/2027",
    "1er février 2027",
    "01.02.2027",
    "46054",
    "",
    "12/31/2027",
    "01-02-1985",
    "01/02/85",
    "1 fév. 2027",
  ]);
  each("contrat", F.parseContractKind, [
    "CDI",
    "CDD",
    "Extra",
    "Apprentissage",
    "apprenti",
    "Stage",
    "CDI temps partiel",
    "saisonnier",
    "intérim",
    "contrat pro",
    "CDD d'usage",
    "",
  ]);
  each("motif cdd", F.parseCddReason, [
    "remplacement",
    "accroissement temporaire d'activité",
    "saisonnier",
    "surcroît",
    "usage",
    "extra",
    "autre",
    "",
  ]);
  each("genre", F.parseGender, [
    "F",
    "M",
    "H",
    "Femme",
    "Homme",
    "Mme",
    "M.",
    "Monsieur",
    "Madame",
    "féminin",
    "X",
    "",
  ]);
  each("décimal", F.parseFrDecimal, [
    "12,50",
    "1 234,5",
    "12.50 €",
    "1.234,50",
    "1,234.50",
    "35h",
    "35h30",
    "abc",
    "",
    "-5",
  ]);
  each("décimal ventes", V.parseFrenchDecimal, [
    "12,50",
    "1 234,50 €",
    "1.234,50",
    "1,234.50",
    "-12,00",
    "(12,00)",
    "12,00-",
    "abc",
    "1.234",
  ]);
  each("date ventes", V.parseDate, [
    "01/02/2026",
    "2026-02-01",
    "1/2/26",
    "31/02/2026",
    "01-02-2026",
    "2026/02/01",
    "01.02.2026",
  ]);
  each("canal", C.parseChannel, [
    "sur place",
    "Salle",
    "à emporter",
    "Emporter",
    "livraison",
    "Uber Eats",
    "Deliveroo",
    "terrasse",
    "bar",
    "click & collect",
    "",
  ]);
  each("heure", C.parseClockTime, ["12:30", "12h30", "9h", "24:00", "1230", "12:30:45", "8:05 PM", "00:00"]);
  each("date heure", C.parseDateTime, [
    "01/02/2026 12:30",
    "2026-02-01T12:30:00",
    "2026-02-01T23:30:00Z",
    "01/02/2026",
    "2026-02-01 12:30:00+01:00",
    "01/02/26 9h05",
  ]);
  each("texte tarif", (x) => P.priceRowsFromText(x).rows.map((r) => [r.ref, r.name, r.unit, r.price]), [
    "TARIF 2027\nTomates grappe kg 2,50\nSalade pièce 0,90\nHuile olive 5 L 32,00",
    "A12 Farine T55 25 kg 18,50\nB3 Sel fin 1 kg 0,80",
    "Tomates ........ 2,50 €\nCarottes ....... 1,10 €",
    "Beurre 82% 9,80 €/kg\nLait 1,10 €/L",
    "Vin rouge 2019 75 cl 8,50\nVin blanc 2021 75 cl 7,00",
  ]);
  await expect(out.join("\n") + "\n").toMatchFileSnapshot("textes/fichiers-lus.txt");
});

it("un millésime n'est jamais une quantité (C12-402)", () => {
  const free = (text: string) => {
    const r = I.extractFreeLines(text).rows[0]!;
    return [r.name, r.quantity, r.unit];
  };
  expect(free("6 bouteilles Bordeaux 2019")).toEqual(["Bordeaux 2019", "6", "bouteilles"]);
  expect(free("Bordeaux 2019 12 bouteilles")).toEqual(["Bordeaux 2019", "12", "bouteilles"]);
  expect(free("6 Chablis 2021")).toEqual(["Chablis 2021", "6", null]);
  expect(I.extractFreeLines("28 décembre 2026\n1er août 2026\nSel 3 kg").rows).toHaveLength(1);
  expect(free("Bordeaux 2019")).toEqual(["Bordeaux 2019", null, null]);
  expect(free("Serviettes : 2000")).toEqual(["Serviettes", "2000", null]);
  expect(free("Serviettes x 2000")).toEqual(["Serviettes", "2000", null]);
  expect(free("Farine 2000 g")).toEqual(["Farine", "2000", "g"]);
  expect(free("Serviettes 3500")).toEqual(["Serviettes", "3500", null]);
});

it("l'heure limite est celle qui suit « avant » (C12-403)", () => {
  const cutoff = (rule: string) => S.parseOrderRule(rule).orderCutoff;
  expect(
    [
      "24h avant 10 h",
      "48h avant 9h30",
      "A/B · 24 h",
      "21 h (avant la fermeture)",
      "avant midi",
      "24 h avant",
      "48 heures avant la livraison",
    ].map(cutoff),
  ).toEqual(["10:00", "09:30", "23:59", "21:00", null, null, null]);
});

it("un total écrit dans la première colonne n'est pas un produit (C12-404)", () => {
  expect(I.extractInventoryRows(T("Référence;Produit;Quantité\nA1;Sel;3\nTotal;;3")).rows.map((r) => r.ref)).toEqual([
    "A1",
  ]);
  const rows = extractPriceRows(T("Référence;Produit;Prix HT\nA1;Sel;0,80\nTOTAL HT;;0,80\nTotal;Eau;1,00")).rows;
  expect(rows.map((r) => [r.ref, r.name])).toEqual([
    ["A1", "Sel"],
    ["Total", "Eau"],
  ]);
});
