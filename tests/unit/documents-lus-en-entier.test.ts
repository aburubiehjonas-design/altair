import { expect, it } from "vitest";
import * as A from "@/lib/administratif/read-document";
import * as B from "@/lib/bank/statement";
import * as M from "@/lib/maintenance/invoice-text";
import * as D from "@/lib/ocr/delivery-note-text";
import * as I from "@/lib/purchasing/product-images";

/**
 * Relevés de banque, bons de livraison, factures, documents administratifs et noms de produits, tous fictifs : ce que ALTAIR en
 * comprend, relu un par un, est dans `textes/documents-lus.txt` et `textes/familles-devinees.txt`.
 * Un changement voulu : `npx vitest run <ce fichier> --update`, puis relire l'écart.
 */
const plain = (_: string, v: unknown) => (v === null || (Array.isArray(v) && !v.length) ? undefined : v);
const bank = (x: string) => {
  const r = B.parseStatement("r.csv", x);
  return {
    l: r.rows.map((y) => [y.bookingDate, y.label, y.amount, y.balanceAfter]),
    e: r.errors.map((e) => `${e.line}: ${e.message}`),
    de: r.periodFrom,
    a: r.periodTo,
  };
};

it("garde ce que chaque lecteur de document comprend", async () => {
  const out: string[] = [];
  const say = (f: () => unknown) => {
    try {
      return JSON.stringify(f(), plain) ?? "rien";
    } catch (e) {
      return `refus : ${(e as Error).message}`;
    }
  };
  const each = (title: string, f: (raw: string) => unknown, cells: string[]) => {
    out.push(`== ${title}`);
    for (const x of cells) out.push(`« ${x.replace(/\n/g, " / ")} » → ${say(() => f(x))}`);
  };

  each("montant banque", B.parseAmount, [
    "12,50",
    "-12,50",
    "12,50-",
    "(12,50)",
    "+12,50",
    "1 234,56",
    "1.234,56",
    "1,234.56",
    "12,50 D",
    "12,50 DB",
    "12,50 CR",
    "− 12,50",
    "1234",
    "0,00",
    "12,5",
    "1.234",
    "1,234",
    "12,50 €",
    "abc",
    "",
  ]);
  each("date banque", B.parseBankDate, [
    "01/02/2026",
    "1/2/26",
    "2026-02-01",
    "20260201",
    "01.02.2026",
    "01-02-26",
    "31/02/2026",
    "01/02/2026 12:30",
    "01 févr. 2026",
    "2/13/2026",
  ]);
  each("relevé", bank, [
    "Date;Libellé;Débit;Crédit\n01/12/2026;CB METRO;120,50;\n02/12/2026;REMISE CB;;1 250,00",
    "Date opération;Date valeur;Libellé;Montant;Solde\n01/12/2026;02/12/2026;LOYER;-2000,00;5000,00\n03/12/2026;03/12/2026;VIR CLIENT;300,00;5300,00",
    "Date,Description,Amount\n2026-12-01,Card payment,-12.50\n2026-12-02,Refund,3.00",
    "Compte 123;;\nPériode du 01/12/2026 au 31/12/2026;;\n;;\nDate;Libellé;Montant EUR\n01/12/2026;EDF;-85,30\nSolde final;;1000,00",
    "Date;Libellé;Montant;Sens\n01/12/2026;EDF;85,30;D\n02/12/2026;REMISE;500,00;C",
    "Date;Libellé;Débit euros;Crédit euros\n01/12/2026;EDF;-85,30;\n02/12/2026;REMISE;;+500,00",
    "Date;Libellé;Montant;Devise\n01/12/2026;USD FEE;-10,00;USD",
    "Date;Libellé;Débit;Crédit\n01/12/2026;DOUBLE;10,00;20,00\n02/12/2026;RIEN;;",
    'Date;Libellé;Montant\n01/12/2026;"Deux ; morceaux";-5,00\n02/12/2026;"Un\ndeux";-6,00',
    "Date;Libellé simplifié;Libellé opération;Montant\n01/12/2026;EDF;PRLV SEPA EDF 123;-85,30",
    "Date de comptabilisation;Libelle simplifie;Libelle operation;Reference;Informations complementaires;Type operation;Categorie;Sous categorie;Debit;Credit;Date operation;Date de valeur;Pointage operation\n01/12/2026;METRO;CB METRO 3011;REF1;;Carte bancaire;Alim;Courses;-54,20;;30/11/2026;01/12/2026;0",
    "dateOp;dateVal;label;category;categoryParent;supplierFound;amount;comment;accountNum;accountLabel;accountbalance\n2026-12-01;2026-12-01;CARTE METRO;x;y;metro;-54,20;;001;Compte;1200.5",
  ]);
  each(
    "bon : ligne",
    (x) => {
      const l = D.parseProductLine(x);
      return l && [l.reference, l.label, l.quantity, l.unit, l.unitPriceHt, l.lineHt];
    },
    [
      "Tomates grappe 5 kg 2,50 12,50",
      "A1234 Beurre doux 82% 2 colis 45,00 90,00",
      "Oeufs plein air x30 3 7,50 22,50",
      "6 x Bouteille Bordeaux 2019 8,00 48,00",
      "Lait entier 1L 12 1,10 13,20",
      "Farine T55 25 kg 2 18,00 36,00",
      "Saumon 2,350 kg 18,50 43,48",
      "TOTAL HT 250,00",
      "TVA 5,5 % 13,75",
      "Coca-Cola 33cl 24 0,45 10,80",
      "Citrons 3kg",
      "10 pce Pain burger",
      "Vin rouge 75 cl 6 5,00 30,00",
      "Crème 35% 5L 4 12,00 48,00",
      "Poulet fermier 1.850 kg 9.20 17.02",
      "3017620422003 Pâte à tartiner 1kg 6 5,90 35,40",
      "Salade 12 0,80 9,60 5,5",
      "Remise 10 % -5,00",
      "Jambon 1 234,50",
      "2 Cagettes pommes golden",
    ],
  );
  each(
    "bon",
    (x) => {
      const n = D.parseDeliveryNoteText(x);
      return { ...n, lines: n.lines.map((l) => [l.label, l.quantity, l.unit, l.unitPriceHt, l.lineHt]) };
    },
    [
      "PRIMEUR EXEMPLE SARL\nBon de livraison N° BL-2026-118\nDate : 29/12/2026\nDésignation Qté Unité PU HT Montant\nTomates 5 kg 2,50 12,50\nSalade 12 pièce 0,80 9,60\nTotal HT 22,10",
      "BL 4567 du 28 décembre 2026\nCave Exemple\nBordeaux 2019 6 bouteilles\nChampagne brut 3 bouteilles",
      "Livraison prévue le 30/12/2026\nCommande du 28/12/2026\nBON DE LIVRAISON 0012345\nDate 29/12/26\nBeurre 2 colis",
    ],
  );
  each("montant facture", M.parseFrenchAmount, [
    "1 234,56",
    "1.234,56",
    "1,234.56",
    "1234.5",
    "12",
    "-12,00",
    "abc",
    "1.234",
    "12,345",
    "0,00",
  ]);
  each("facture", M.parseInvoiceText, [
    "FROID SERVICE EXEMPLE\n1 rue des Essais 75001 Paris\nSIRET 123 456 789 00012\nFacture N° F-2026-045\nDate : 15/12/2026\nÉchéance : 15/01/2027\nTotal HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00",
    "Facture 2026/12/001 du 3 décembre 2026\nPlomberie Exemple SAS\nMontant HT : 250,00 €\nTVA (10%) : 25,00 €\nNet à payer : 275,00 €",
    "DEVIS n° D-12\nDate 01/12/2026\nTotal TTC 500,00 €",
    "AVOIR N° AV-7\nDate : 02/12/2026\nTotal HT -50,00\nTVA 20% -10,00\nTotal TTC -60,00",
    "Facture n° 12\nLe 01/12/2026\nTotal HT 100,00\nTVA 5,5% 2,75\nTVA 20% 10,00\nTotal TTC 112,75\nAcompte versé 50,00\nReste à payer 62,75",
  ]);
  each("document", (x) => A.guessDocument(x, "scan.pdf"), [
    "Attestation d'assurance responsabilité civile professionnelle\nvalable du 01/01/2027 au 31/12/2027\nFait le 15/12/2026",
    "Extrait Kbis\nÀ jour au 10 décembre 2026\nImmatriculée le 05/03/2020\nDurée de la personne morale jusqu'au 05/03/2119",
    "Rapport de vérification des installations électriques\nDate de la visite : 12/11/2026\nProchaine vérification : 11/2027",
    "Permis d'exploitation\nDélivré le 04/05/2020\nValable 10 ans",
    "Attestation de vigilance URSSAF\nÀ la date du 30/11/2026",
    "Certificat de ramonage\nIntervention du 03/10/2026",
    "Contrat de bail commercial\nprend effet le 1er avril 2021 pour neuf années",
    "Vérification annuelle des extincteurs\nEffectuée le 20.06.2026\nProchaine visite juin 2027",
    "Attestation de formation hygiène alimentaire HACCP\nle 14 et 15 septembre 2025",
    "Liste de courses\npain, lait",
  ]);
  each("unité", I.unitFromText, [
    "kg",
    "Kilos",
    "g",
    "L",
    "litres",
    "bouteille",
    "btl",
    "bt",
    "pièce",
    "pce",
    "u",
    "colis",
    "ctn",
    "carton",
    "barquette",
    "botte",
    "sachet",
    "xyz",
    "cl",
    "bidon",
  ]);
  each("fiche devinée", (x) => I.guessProductSheet(x), [
    "Tomates grappe",
    "Bordeaux 2019 75cl",
    "Coca-Cola 33cl",
    "Liquide vaisselle",
    "Saumon frais",
    "Entrecôte",
    "Oeufs plein air x30",
    "Farine T55",
    "Papier toilette",
    "Café grains",
    "Crème 35%",
    "Champagne brut",
    "Huile de friture",
    "Sacs poubelle 100L",
    "Pain burger",
    "Eau minérale 1,5L",
    "Bière blonde fût",
    "Vinaigre de vin",
    "Sauce au vin",
    "Beurre de cacahuète",
    "Thé vert",
    "Thon",
    "Gants nitrile",
    "Serviettes papier",
    "Lait de coco",
    "Pomme de terre",
    "Pommes",
    "Jus d'orange",
    "Vin de cuisine",
    "Bar",
    "Charbon de bois",
    "Cabillaud sauce vierge",
    "Pommes à compote",
    "Sauce au poivre",
  ]);
  await expect(out.join("\n") + "\n").toMatchFileSnapshot("textes/documents-lus.txt");
});

const NOMS =
  `Vinaigre balsamique;Vinaigre de cidre;Moutarde à l'ancienne;Sauce soja;Sauce bordelaise;Sauce poivre;Lait de coco;Lait d'amande;Lait en poudre;Lait concentré;Crème de cassis;Crème de marrons;Crème brûlée;Crème anglaise;Beurre d'escargot;Thé glacé pêche;Sirop d'érable;Sirop de menthe;Café moulu;Sucre vanillé;Sucre de canne;Riz au lait;Pâte feuilletée;Pâte brisée;Pâte à pizza;Pâte de fruits;Pâte à tartiner;Pâté de campagne;Pâtes penne;Chips;Olives vertes;Huile d'olive;Huile de tournesol;Huile de noix;Tapenade;Pomme duchesse;Pommes frites surgelées;Compote de pommes;Jus de citron;Citronnade;Tarte aux pommes;Tarte citron;Glace vanille;Sorbet citron;Café gourmand;Eau de javel;Eau de fleur d'oranger;Essuie-tout;Papier cuisson;Papier alu;Film étirable;Boîte à pizza;Sac kraft;Paille carton;Verre à vin;Verre ballon;Assiette;Tire-bouchon;Bouchon;Détartrant;Pastille lave-vaisselle;Liquide de rinçage;Balai;Serpillière;Éponge;Savon mains;Gel hydroalcoolique;Sel fin;Gros sel;Sel de Guérande;Poivre noir;Poivre de Sichuan;Poire williams;Eau-de-vie de poire;Liqueur de café;Tomates pelées;Concentré de tomate;Ketchup;Tomates séchées;Champignons de Paris;Cèpes surgelés;Escargots;Cuisses de grenouille;Foie gras de canard;Magret séché;Jambon de Bayonne;Jambon blanc;Saucisse de Toulouse;Steak haché;Côte de boeuf;Côtes du Rhône;Côtes de Provence;Filet mignon;Filet de bar;Bar de ligne;Loup;Coquilles Saint-Jacques;Moules;Moules à gâteau;Oeufs de lump;Caviar;Oeuf liquide;Blanc d'oeuf;Parmesan;Bleu;Crème chantilly;Fromage de chèvre;Beurre demi-sel;Margarine;Pain de mie;Pain hamburger;Muffins;Croûtons;Chapelure;Gélatine;Levure;Farine de blé;Maïzena;Miel;Confiture fraise;Yaourt aux fruits;Mousse au chocolat;Coulis framboise;Purée de mangue;Fruits secs;Raisins secs;Vin cuisson blanc;Porto cuisine;Cidre brut;Bière sans alcool;Panaché;Tonic;Kombucha;Lait entier;Lait UHT;Lait infantile;Infusion verveine;Verveine fraîche;Menthe fraîche;Menthe poivrée thé;Haricots verts;Haricots rouges;Lentilles vertes;Pois chiches;Maïs doux;Popcorn;Ciboulette;Salade composée;Salade de fruits;Avocat;Mozzarella di bufala;Burrata;Bouillon de volaille;Fumet de crustacés;Bisque de homard;Soupe à l'oignon;Rouleaux de printemps;Rouleau adhésif;Couteau office;Bougies;Allumettes;Charbon;Gaz;Ampoule;Pile;Rillettes de thon;Tarama;Anchois à l'huile;Thon à l'huile;Sardines à l'huile;Bonbons;Chewing-gum;Curry;Crevettes au curry;Poulet curry;Poulet fumé;Saumon fumé;Truite fumée;Cassoulet;Choucroute;Choux à la crème;Chou rouge;Éclair café;Éclair chocolat;Tiramisu;Panna cotta;Cheesecake;Brownie;Madeleine;Macaron;Magnum Bordeaux;Pastis;Cognac VSOP;Get 27;Limoncello;Amaretto;Vermouth;Rosé de Provence;Blanc de blancs;Picpoul;Gewurztraminer;Médoc;Saint-Émilion;Pouilly fumé;Muscat;Sangria;Eau pétillante;Orangina;Jus de tomate`.split(
    ";",
  );

it("garde la famille devinée de chaque nom courant", async () => {
  const out = NOMS.map((n) => {
    const s = I.guessProductSheet(n);
    return `${n} → ${s.family ?? "sans famille"}, ${s.category}, ${s.unit}`;
  });
  await expect(out.join("\n") + "\n").toMatchFileSnapshot("textes/familles-devinees.txt");
});

it("range chaque nom d'après ce que c'est, pas d'après un mot (C12-405)", () => {
  const family = (n: string) => I.guessProductSheet(n).family;
  expect(["Eau de javel", "Moules à gâteau", "Verre à vin"].map(family)).toEqual(Array(3).fill("Hygiène et entretien"));
  expect(["Côtes de Provence rosé", "Médoc 2019", "Crème de cassis", "Thé glacé pêche"].map(family)).toEqual(
    Array(4).fill("Boissons"),
  );
  expect(["Tomates pelées 5/1", "Vinaigre de vin", "Rouleaux de printemps"].map(family)).toEqual(
    Array(3).fill("Épicerie"),
  );
  // Ce qui était juste le reste.
  expect(["Cabillaud sauce vierge", "Côte de boeuf", "Pommes à cidre", "Moules de bouchot"].map(family)).toEqual([
    "Poissons et fruits de mer",
    "Viandes et volailles",
    "Fruits et légumes",
    "Poissons et fruits de mer",
  ]);
  expect(I.guessProductSheet("Café grains", "KG").unit).toBe("kg");
});

it("une ligne de solde ou de total sous la date ne fait plus refuser le relevé (C12-406)", () => {
  const { rows, errors } = B.parseCsvStatement(
    "Date;Libellé;Montant\n01/12/2026;EDF;-85,30\nSolde final;;1000,00\nTotal des opérations;;-85,30\nTotaux;;-85,30",
  );
  expect([rows.length, errors]).toEqual([1, []]);
  // Une vraie date illisible reste signalée.
  expect(B.parseCsvStatement("Date;Libellé;Montant\n32/12/2026;EDF;-85,30").errors).toHaveLength(1);
});

it("la date du bon n'est ni celle de la commande ni celle prévue (C12-407)", () => {
  const note = (text: string) => D.parseDeliveryNoteText(text);
  expect(note("Commande du 28/12/2026\nLivraison prévue le 30/12/2026\nDate 29/12/2026\nBeurre 2 colis")).toMatchObject(
    {
      date: "2026-12-29",
      supplierName: null,
    },
  );
  for (const name of ["Les 3 Fermes", "Boucherie 2 Rives"])
    expect(note(`${name}\nBON DE LIVRAISON 0012345\nBeurre 2 colis`).supplierName).toBe(name);
  expect(note("BON DE LIVRAISON 0012345\nTomates 12\nCave Exemple").supplierName).toBe("Cave Exemple");
  expect(note("Commande du 28/12/2026\nBeurre 2 colis").date).toBe("2026-12-28");
  expect(["BL 45 du 1er février 2027", "BL 45 du 9 août 2027", "BL 45 du 3 mai 2027"].map((t) => note(t).date)).toEqual(
    ["2027-02-01", "2027-08-09", "2027-05-03"],
  );
});

it("un montant n'est jamais le nom de l'entreprise (C12-408)", () => {
  const seller = (text: string) => M.parseInvoiceText(text).seller;
  expect(seller("Facture n° 12\nLe 01/12/2026\nTVA 20 % 10,00\nReste à payer 62,75\nFroid Exemple")).toBe(
    "Froid Exemple",
  );
  expect(seller("Facture n° 12\nNet à payer 62,75")).toBe(null);
  for (const name of ["Net Express", "Net Propreté SARL", "Base Froid Services", "Reste au Chaud", "TVA Conseil SARL"])
    expect(seller(`${name}\nClient Exemple\nTotal TTC 10,00`)).toBe(name);
  for (const line of [
    "Net HT 10,00",
    "Base imposable 10,00",
    "Reste dû 5,00",
    "Acompte versé 5,00",
    "Net : 10,00",
    "Base TVA",
  ])
    expect(seller(`${line}\nFroid Exemple`)).toBe("Froid Exemple");
  expect(seller("Nettoyage Exemple\nTotal TTC 10,00")).toBe("Nettoyage Exemple");
});
