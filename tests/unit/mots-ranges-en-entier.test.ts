import { expect, it } from "vitest";
import { categorize, DEFAULT_RULES } from "@/lib/bank/rules";
import { suggestTarget } from "@/lib/pennylane/categories";
import { costCenterForFamily } from "@/lib/purchasing/cost-centers";
import * as FP from "@/lib/reputation/find-page";
import * as PL from "@/lib/reputation/platforms";
import * as Q from "@/lib/reputation/quotable";
import * as RS from "@/lib/reputation/reply-safety";
import * as RC from "@/lib/reputation/review-card";
import * as RL from "@/lib/reputation/review-language";
import * as DP from "@/lib/social/date-passee";
import * as IN from "@/lib/social/insights";
import * as S from "@/lib/social/rules";

/**
 * Publications, avis, libellés de banque et catégories Pennylane, tous fictifs : ce que ALTAIR en comprend, relu un par un, est
 * dans `textes/publications-et-avis-lus.txt` et `textes/libelles-ranges.txt`.
 * Un changement voulu : `npx vitest run <ce fichier> --update`, puis relire l'écart.
 */
it("garde ce que ALTAIR comprend d'une publication ou d'un avis", async () => {
  const out: string[] = [];
  const say = (f: () => unknown) => JSON.stringify(f()) ?? "rien";
  const each = (title: string, f: (raw: string) => unknown, cells: string[]) => {
    out.push(`== ${title}`);
    for (const x of cells) out.push(`« ${x} » → ${say(() => f(x))}`);
  };

  each("hashtags", S.parseHashtags, [
    "#resto #paris",
    "resto, paris",
    "resto paris",
    "#Café-crème",
    "#resto#paris",
    "#resto #Resto",
    "l'apéro",
    "#2027",
    "été;hiver",
    "",
    "#😀 #ok",
    "# resto",
  ]);
  each("mentions", (x) => S.countMentions(x), ["@a et @b", "mail a@b.fr", "@chez.nous !", "(@a)", "@"]);
  each("nb hashtags", (x) => S.countHashtags(x), ["#a #b", "a#b", "n°#1", "#été #crème_brûlée"]);
  each("date passée (publication le 10/01/2027)", (x) => DP.datePassee(x, "2027-01-10"), [
    "Menu du 31 décembre",
    "Ce soir concert",
    "Le 5 janvier, galette",
    "Le 15 janvier, galette",
    "Jusqu'au 9 janvier",
    "Samedi 9 janvier",
    "Dimanche 10 janvier",
    "Réveillon 2026",
    "Ouvert depuis le 3 mars 2019",
    "Du 5 au 12 janvier",
    "Le 9/01 soirée",
    "Le 11/01 soirée",
    "14 février Saint-Valentin",
    "Du 20 décembre au 5 janvier",
    "Plat à 12.01 €",
    "1er janvier : ouvert",
    "Le 5 jan. galette",
    "depuis le 5 janvier",
    "Rendez-vous le 9 janvier 2028",
    "Le 31/12/2026 bal",
  ]);
  each(
    "adresse d'avis",
    (x) => [
      FP.platformOfUrl(x),
      ...(["tripadvisor", "thefork", "facebook"] as never[]).map((c) => FP.recognizePage(c, x)?.pageUrl ?? "-"),
    ],
    [
      "https://www.tripadvisor.fr/Restaurant_Review-g187147-d123456-Reviews-Exemple-Paris.html",
      "https://www.thefork.fr/restaurant/exemple-r12345",
      "https://www.facebook.com/exemple",
      "facebook.com/exemple/reviews",
      "https://www.tripadvisor.fr/",
      "https://evil.example/tripadvisor.fr",
      "https://tripadvisor.fr.evil.example/x",
      "https://www.lafourchette.com/restaurant/exemple-r12345",
      "http://m.facebook.com/exemple",
      "exemple",
    ],
  );
  each("note", PL.parseRating, [
    "4,5",
    "4.5/5",
    "4,5 / 5",
    "9,2/10",
    "9.2",
    "5",
    "0",
    "5,1",
    "4,55",
    "abc",
    "",
    "4 étoiles",
  ]);
  each("nombre d'avis", PL.parseCount, [
    "1 234",
    "1.234",
    "1,234",
    "250 avis",
    "1,2 k",
    "1.2K",
    "0",
    "-3",
    "abc",
    "",
    "(250)",
    "12,5",
  ]);
  each("adresse propre", PL.cleanUrl, [
    "exemple.fr",
    "http://exemple.fr",
    "https://exemple.fr/a b",
    "javascript:alert(1)",
    "",
    "ftp://exemple.fr",
    "https://",
    "exemple",
    " https://exemple.fr ",
    "https://exemple.fr?x=1#y",
  ]);
  each("notes citées", RS.citedRatings, [
    "Merci pour vos 5 étoiles",
    "Merci pour ce 4/5",
    "votre note de 3",
    "cinq étoiles, merci",
    "Nos 2 étoiles Michelin",
    "5★",
    "un 10/10",
    "à 12/5",
    "table de 4",
    "votre 4,5/5",
  ]);
  each("reste de modèle", RS.leftoverMarkers, [
    "Bonjour {prenom}",
    "Bonjour [Prénom]",
    "Bonjour {{nom}}",
    "Bonjour <nom>",
    "Bonjour XXX",
    "Bonjour Jean",
    "(voir menu)",
    "[…]",
    "Bonjour ___",
    "Bonjour %prenom%",
  ]);
  each("langue", RL.detectReviewLanguage, [
    "Très bon",
    "Very good",
    "Muy bueno",
    "Molto buono",
    "Sehr gut",
    "Super",
    "Top !",
    "Excellent",
    "Perfect",
    "Goed eten",
    "Muito bom",
    "とても美味しい",
    "很好吃",
    "ممتاز",
    "Отлично",
    "맛있어요",
    "Bien",
    "Good food",
    "Parfait",
    "Ok",
    "👍",
    "Lecker",
    "Tutto perfetto",
    "Excelente comida",
    "La comida estaba fría",
    "Service was slow",
    "Le service était lent",
    "Bardzo dobre",
    "Mycket bra",
    "Çok güzel",
  ]);
  each("citable", Q.isQuotable, [
    "Excellent repas, nous reviendrons !",
    "Très bon mais service lent",
    "Merci à Paul pour son accueil",
    "Le meilleur couscous de Paris",
    "Ok",
    "Moins cher que chez Exemple",
    "Appelez-moi au 06 12 34 56 78",
    "Rien à redire",
    "Aucun défaut, un délice",
    "Pas mauvais du tout",
    "Service impeccable et plats savoureux",
    "On a attendu 1 h mais c'était bon",
    "Je recommande vivement",
    "Excellent, mon mari diabétique a adoré",
  ]);
  each("téléphone", RC.frPhone, [
    "0123456789",
    "+33123456789",
    "0033123456789",
    "01.23.45.67.89",
    "01 23 45 67 89",
    "123",
    "+44 20 7946 0958",
    "+33 (0)1 23 45 67 89",
    "3949",
    "06-12-34-56-78",
  ]);
  each("sujet cité", (x) => IN.mentionsSubject(x, "Tarte aux pommes"), [
    "Notre tarte aux pommes",
    "La tarte pomme du jour",
    "Tartes",
    "TARTE AUX POMMES !",
    "tarteauxpommes",
  ]);
  each("texte d'idée", IN.repeatKey, ["Le Couscous Royal !", "Couscous  royal", "Crème brûlée", "Œuf mayo"]);
  for (const d of [["2027-01-04"], ["2027-12-27"], ["2026-12-28"]])
    out.push(`semaine ${d[0]} → ${S.semaineEnMots(d[0]!)}`);
  for (const [a, b] of [
    ["2027-01-01", "2026-12-30"],
    ["2027-01-01", "2027-02-02"],
    ["2027-03-28", undefined],
  ] as const)
    out.push(`jour ${a} (${b}) → ${S.frLongDay(a, b)}`);
  for (const n of [0, 1, 2, 3, 10, 11])
    out.push(
      `photos ${n} → ${["photo", "carrousel", "post", "story", "reel"].map((k) => S.mediaCountProblem(k as never, n) ?? "ok").join(" | ")}`,
    );
  await expect(out.join("\n") + "\n").toMatchFileSnapshot("textes/publications-et-avis-lus.txt");
});

it("garde le poste proposé pour chaque libellé", async () => {
  const O =
    `PRLV SEPA URSSAF ILE DE FRANCE;PRLV EDF ENTREPRISES;VIR LOYER JANVIER;VIR SEPA EMPLOYER BRANDS;CB METRO PARIS;PRLV SEPA DGFIP TVA;ECHEANCE PRET 123;ECH. PRET PRO;VIR SALAIRE M X;VIR PAIE DECEMBRE;VIR ACOMPTE SALARIE;PRLV ORANGE PRO;PRLV FREE;PRLV BOUYGUES TELECOM;PRLV SFR;PRLV AXA ASSURANCES;PRLV MAAF;PRLV MMA;RETRAIT DAB;CB RETRAITE CONSEIL;PRLV KLESIA;PRLV MALAKOFF HUMANIS;COM CARTE;COMMISSION TPE;COMMISSIONS UBER EATS;FRAIS TENUE COMPTE;COTISATION CARTE;COTIS FORFAIT PRO;PRLV ENGIE;PRLV VEOLIA EAU;EAU DE PARIS;PRLV TOTALENERGIES ELECTRICITE;PRLV SACEM;PRLV SPRE;IMPOT SUR LES SOCIETES;CFE 2026;TAXE FONCIERE;TAXE SUR LES SALAIRES;AMENDE;VIR INTERNE;PRLV LEASING;PRLV LOCAM;CB AMAZON;CB LEROY MERLIN;PRLV SWILE;PRLV EDENRED FRANCE;PRLV PENNYLANE;PRLV CASHPAD;METRO PRODUITS FRAIS;REMISE CHEQUE EMIS;VIR FOURNISSEUR POMONA;TRANSGOURMET;CB STATION TOTAL;INTERETS DEBITEURS;AGIOS;FRAIS IRREGULARITE;PRLV PREVOYANCE;MUTUELLE GAN;MEDECINE DU TRAVAIL;PRLV GOOGLE ADS;CHAMBRE METIERS;COMMISSAIRE AUX COMPTES`.split(
      ";",
    );
  const I =
    `REMISE CB 0112;REM CB;TELECOLLECTE 123;VERSEMENT ESPECES;VRST ESPECES;REMISE CHEQUES;VIR UBER EATS;VIR UBER BV;VIR DELIVEROO;VIR EDENRED;VIR PLUXEE;VIR SWILE;VIR UP DEJEUNER;VIR BIMPLI;VIR ANCV;VIR SUMUP;VIR STRIPE;VIR ZETTLE;VIR THEFORK;REMBOURSEMENT DGFIP;VIR APPORT ASSOCIE;DEBLOCAGE PRET;VIR JUST EAT;ANNULATION CB;REMISE AMEX;AMERICAN EXPRESS;VIR WORLDLINE;INDEMNITE ASSURANCE;INTERETS CREDITEURS`.split(
      ";",
    );
  const P =
    `Achats alimentaires;Achats boissons;Alcool;Boissons sans alcool;Café;Thé;Viandes;Poissonnerie;Légumes;Fruits et légumes;Crèmerie;Épicerie;Pain;Pain et viennoiserie;Surgelés;Produits laitiers;Oeufs;Glaces;Traiteur;Salaires;Salaires nets;Charges sociales;URSSAF;Extras;Indemnités de stage;Médecine du travail;Tickets restaurant;Titres-restaurant;Transport du personnel;Formation;Recrutement;Loyer;Charges locatives;Taxe foncière;Électricité;Gaz;Eau;Assurance;Assurance multirisque;Mutuelle;Téléphone;Internet;Téléphonie et internet;Logiciels;Logiciel de caisse;Caisse;Matériel de cuisine;Petit matériel;Entretien et réparations;Nettoyage;Blanchisserie;Linge;Produits d'entretien;Emballages;Consommables;Vaisselle;Expert-comptable;Honoraires;Avocat;Commissions Uber Eats;Commissions Deliveroo;Commissions plateformes;Livraison;Commission bancaire;Frais bancaires;Frais de carte bancaire;Intérêts d'emprunt;Emprunt;Publicité;Marketing;Réseaux sociaux;Site internet;Impôts;Impôt sur les sociétés;CFE;TVA à payer;TVA;Taxe sur les salaires;Taxe d'apprentissage;Amendes;Divers;Non catégorisé;Ventes;Ventes à emporter;Chiffre d'affaires;Virement interne;Apport en compte courant;Musique;SACEM;Redevance SACEM;Leasing;Crédit-bail;Location de matériel;Location;Location saisonnière;Terrasse;Redevance terrasse;Droit de terrasse;Carburant;Essence;Parking;Déplacements;Voyages;Taxi;Frais de port;Transport sur achats;Fournitures de bureau;Fournitures;Cadeaux clients;Décoration;Fleurs;Dératisation;Hygiène et sécurité;Extincteurs;Sécurité;Alarme;Vidéosurveillance;Ordures ménagères;Déchets;Huiles usagées;Huile;Gaz cuisine;Bouteilles de gaz;Bouteilles;Eau minérale;Eaux;Jus de fruits;Vinaigre;Cave;Sous-traitance;Intérim;Immobilisations;Travaux;Investissement;Dons;Abonnements;Presse;Cotisation syndicale;Cotisation UMIH;Cotisations professionnelles;Frais de personnel;Repas du personnel;Uniformes;Vêtements de travail;Pourboires;Remboursement client;Remises fournisseurs;Avoirs fournisseurs`.split(
      ";",
    );
  const out = [
    "== sorties d'argent",
    ...O.map((x) => `${x} → ${categorize(x, "-10", DEFAULT_RULES) ?? "à classer"}`),
    "== entrées d'argent",
    ...I.map((x) => `${x} → ${categorize(x, "10", DEFAULT_RULES) ?? "à classer"}`),
    "== catégories Pennylane",
    ...P.map((x) => `${x} → ${suggestTarget(x) ?? "à ranger"}`),
  ];
  await expect(out.join("\n") + "\n").toMatchFileSnapshot("textes/libelles-ranges.txt");
});

it("une catégorie Pennylane n'est pas rangée sur un mot trompeur (C12-409)", () => {
  expect(
    ["Cotisation UMIH", "Cotisations retraite", "Redevance SACEM", "Redevance de terrasse", "Redevance franchise"].map(
      suggestTarget,
    ),
  ).toEqual(["fees", "payroll", "other", null, "franchise_royalties"]);
  expect(
    ["Crédit-bail véhicule", "Bail commercial", "Jus de fruits", "Fruits", "Huiles usagées", "Œufs"].map(suggestTarget),
  ).toEqual([null, "rent", "beverage", "food", "cleaning_maintenance", "food"]);
  expect(suggestTarget("The Fork")).toBe("platform_commissions");
});

it("une date passée écrite en chiffres est signalée (C12-410)", () => {
  const past = (text: string) => DP.datePassee(text, "2027-01-10");
  expect(["Bal le 31/12/2026", "Soirée samedi 9/01", "Le 05/01/27, galette", "Le 5 jan. galette"].map(past)).toEqual([
    "31 décembre",
    "9 janvier",
    "5 janvier",
    "5 jan",
  ]);
  const calm = [
    "Ouvert 24/7",
    "Noté 10/10",
    "Le 1/2 pichet à 6 €",
    "Du 05/01 au 12/01",
    "Le 11/01",
    "Depuis le 05/01/2027",
    "Le 32/12/2026",
    "4/5 sur Google",
  ];
  expect(calm.map(past)).toEqual(calm.map(() => null));
});

it("un libellé de banque n'est pas rangé sur un morceau de mot (C12-411)", () => {
  const out = (x: string) => categorize(x, "-10", DEFAULT_RULES);
  const inn = (x: string) => categorize(x, "10", DEFAULT_RULES);
  expect(
    ["VIR SEPA EMPLOYER BRANDS", "VIR LOYER JANVIER", "PRLVLOYERSCI", "TAXE SUR LES SALAIRES", "VIR SALAIRE"].map(
      out,
    ),
  ).toEqual([null, "loyer", "loyer", "impots_tva", "salaires"]);
  // Deux sens possibles : laissé à classer.
  expect(["PAIEMENT CB METRO", "COTISATION CFE CGC"].map(out)).toEqual([null, null]);
  expect(["REMISE CHEQUES", "REMISE AMEX", "VIR UBER BV", "VIR JUST EAT"].map(inn)).toEqual([
    "ventes_autres",
    "ventes_cb",
    "ventes_autres",
    "ventes_autres",
  ]);
  // Une règle proposée range au moins son propre mot, dans son propre poste.
  for (const r of DEFAULT_RULES)
    expect([r.keyword, (r.direction === "in" ? inn : out)(r.keyword)]).toEqual([r.keyword, r.category]);
});

it("un mot du bar qui parle de cuisine reste en cuisine (C12-412)", () => {
  const kitchen = [
    "Jus de viande",
    "Jus de veau",
    "Cave à fromages",
    "Bar (poisson)",
    "Bar de ligne",
    "Filets de bar",
    "Veau",
  ];
  expect(kitchen.map(costCenterForFamily)).toEqual(kitchen.map(() => "cuisine"));
  const bar = ["Bar", "Jus de fruits", "Jus", "Cave", "Caviste", "Cave à vins", "Bar et cave", "Vins de la cave"];
  expect(bar.map(costCenterForFamily)).toEqual(bar.map(() => "bar"));
});
