/** IA.LTAIR : calculs dont la question donne tous les nombres. Attendus posés à la main (C15-269, C15-270). */
import { describe, expect, it } from "vitest";
import { calculette } from "@/lib/ialtair/calculette";
import { calculer, memeCalcul } from "@/lib/ialtair/savoir";
import { normaliser } from "@/lib/ialtair/texte";

const plat = (s?: string) => s?.replace(/[\u202f\u00a0]/g, " ");
const dire = (q: string) => plat(calculette(normaliser(q))?.texte);
const prix = (q: string) => plat(calculer(normaliser(q))?.texte);

describe("prix de vente : une marge n'est pas un coût matière", () => {
  it.each([
    // Coût 9 € et 75 % de marge : le coût est le quart du prix, donc 36 €, et non 9 ÷ 0,75 = 12 €.
    [
      "prix de vente pour un coût de 9 euros avec 75 % de marge",
      "Prix de vente : 36,00 € HT, soit 39,60 € TTC avec une TVA de 10 %.",
    ],
    ["coût 9 euros marge 70 %", "Prix de vente : 30,00 € HT, soit 33,00 € TTC avec une TVA de 10 %."],
    [
      "un plat me coûte 3 euros je veux un food cost de 30 %",
      "Prix de vente : 10,00 € HT, soit 11,00 € TTC avec une TVA de 10 %.",
    ],
    ["prix de vente pour un coût de 4,50 à 30 %", "Prix de vente : 15,00 € HT, soit 16,50 € TTC avec une TVA de 10 %."],
    // 18 € TTC font 16,36 € HT ; moins 5 €, il reste 11,36 €, soit 69,44 %.
    ["un plat à 18 euros il me coûte 5 euros c'est bien", "Marge : 11,36 € HT par portion, soit 69,44 % du prix."],
    // 16 € TTC font 14,55 € HT ; moins 4,20 €, il reste 10,35 €.
    [
      "je vends un burger 16 euros TTC il me coûte 4,20 quelle est ma marge",
      "Marge : 10,35 € HT par portion, soit 71,13 % du prix.",
    ],
    // 32 € TTC à 20 % font 26,67 € HT ; moins 8 €, il reste 18,67 €.
    ["un vin acheté 8 euros vendu 32", "Marge : 18,67 € HT par portion, soit 70 % du prix."],
    ["un vin acheté 8 euros vendu 32 euros ht", "Marge : 24,00 € HT par portion, soit 75 % du prix."],
  ])("« %s »", (q, attendu) => {
    expect(prix(q)).toBe(attendu);
  });
  it("la suite refait le même calcul", () => {
    const avant = normaliser("à combien je dois vendre une entrecôte qui me coûte 9 euros");
    const refait = (suite: string, de = avant) => prix(memeCalcul(de, normaliser(suite)) ?? "");
    expect(refait("et avec 75 % de marge")).toMatch(/^Prix de vente : 36,00 € HT/);
    expect(refait("et à 25 % de coût matière")).toMatch(/^Prix de vente : 36,00 € HT/);
    expect(refait("et s'il coûte 12 euros")).toMatch(/ 40,00 € HT/);
    expect(refait("et à 10 %", normaliser("250 euros HT en TTC à 20 %"))).toBe("250,00 € HT font 275,00 € TTC.");
    expect(memeCalcul(avant, "et la semaine derniere")).toBeNull();
  });
});

describe("calculette", () => {
  it.each([
    ["j'ai vendu 80 plats à 15 euros ça fait combien", "80 plats à 15,00 € font 1 200,00 €."],
    ["7 h 30 fois 5 jours", "7 h 30 × 5 = 37 h 30."],
    [
      "3 personnes à 12,50 € de l'heure pendant 5 heures",
      "187,50 € pour 15 h de travail, avant cotisations patronales.",
    ],
    [
      "combien d'heures dans un mois à 39 heures",
      "39 heures par semaine font 169 heures par mois en moyenne, pauses non payées à part.",
    ],
    [
      "500 euros de vente par jour ça fait combien par mois",
      "15 000,00 € pour 30 jours ouverts, ou 13 000,00 € pour 26 jours, avec un jour de fermeture par semaine.",
    ],
    ["prix au kilo si 250 grammes coûtent 4 euros", "16,00 € le kilo."],
    ["prix au litre si 75 cl coûtent 6 euros", "8,00 € le litre."],
    ["combien de portions dans 5 kg à 180 grammes", "27 portions de 180 g, avant pertes (épluchage, parage, cuisson)."],
    ["remise de 10 % sur 45 euros", "Il reste 40,50 € à payer : la remise est de 4,50 €."],
    ["coefficient pour 70 % de marge", "Coefficient 3,33 : le prix de vente HT est le coût multiplié par ce nombre."],
    [
      "quel prix pour gagner 10 euros sur un plat qui coûte 4 euros",
      "14,00 € HT, soit 15,40 € TTC avec une TVA de 10 %.",
    ],
    [
      "un plat à 15 euros TTC avec 30 % de coût matière je peux dépenser combien",
      "4,09 € HT de marchandises au plus, pour rester à 30 % de coût matière.",
    ],
    [
      "combien doit me coûter un plat vendu 20 euros",
      "5,45 € HT de marchandises au plus, pour rester à 30 % de coût matière.",
    ],
    [
      "j'ai 1200 euros de charges et 65 % de marge il faut vendre combien",
      "1 846,15 € HT de ventes pour couvrir 1 200,00 € de charges.",
    ],
    ["180 euros de recette pour 12 couverts ça fait quel ticket moyen", "15,00 € chacun."],
    ["partager 450 euros de pourboires entre 6", "75,00 € chacun."],
    ["300 euros de matière pour 1000 euros de ventes ça fait quel ratio", "30 % des ventes."],
    ["le chiffre est passé de 8000 à 9200 ça fait combien en pourcentage", "Hausse de 15 %."],
    ["le chiffre est passé de 9200 à 8000 ça fait combien en pourcentage", "Baisse de 13 %."],
    ["combien d'heures entre 17h30 et 23h15", "5 h 45, pause comprise."],
    ["mon ca est passé de 180000 à 200000 quelle évolution", "Hausse de 11,1 %."],
    ["entre 18h et 23h combien d'heures", "5 h, pause comprise."],
    ["combien d'heures entre 18h et 1h30", "7 h 30, fin le lendemain, pause comprise."],
    [
      "une bouteille de 75 cl à 12 euros fait combien de verres de 12 cl",
      "6 verres de 12 cl, soit 2,00 € de coût par verre.",
    ],
    ["combien de tva sur 3500 euros de ventes ttc à 10 %", "318,18 € de TVA dans 3 500,00 € TTC à 10 %."],
    ["5 % de remise sur une note de 240 euros", "Il reste 228,00 € à payer : la remise est de 12,00 €."],
    ["prix HT d'un menu à 25 euros", "22,73 € HT avec une TVA de 10 %, ou 20,83 € HT pour de l'alcool (20 %)."],
    ["12 serveurs payés 1800 euros ça fait combien", "12 serveurs à 1 800,00 € font 21 600,00 €."],
  ])("« %s »", (q, attendu) => {
    expect(dire(q)).toBe(attendu);
  });
  it("baisser ses prix : 100 ÷ 95, soit 5,3 % de ventes en plus", () => {
    expect(dire("si je baisse mes prix de 5 % je dois vendre combien en plus")).toMatch(
      /^Il faut vendre 5,3 % de plus/,
    );
  });
  it.each([
    "combien de plats vendus hier",
    "si j'augmente mes prix de 5 %",
    "si j'embauche un serveur à 2000 euros",
    "prix au kilo du beurre",
    "prix au litre si 250 grammes coûtent 4 euros",
    "combien de portions dans 5 kg à 0 grammes",
    "coefficient pour 100 % de marge",
    "10 jours à 15 euros",
    "ca du 12 novembre",
    "ventes entre 12h et 14h",
    "un plat à 15 euros",
    "combien de couverts entre 12h et 14h",
  ])("laisse passer « %s »", (q) => {
    expect(dire(q)).toBeUndefined();
  });
  // Audit 360°, chantier 13, tour 52 : une fin de phrase répétée ne doit jamais bloquer le serveur.
  it.each([" ca fait en tout", " ca fait combien au total", " en tout", " cela donne quoi", " combien"])(
    "une fin répétée se lit d'un trait : « %s »",
    (fin) => {
      const debut = performance.now();
      for (const n of [1, 12, 28]) {
        dire(`12 plats à 15 €${fin.repeat(n)} !x`);
        dire(`12 plats à 15 €${fin.repeat(n)} alors`);
      }
      expect(performance.now() - debut).toBeLessThan(1_000);
    },
  );
});

describe("tour 36 : tournures des prix, des heures et du crédit (CA15-52)", () => {
  it("ce que le plat me revient, ce que je veux gagner, le coefficient seul", () => {
    expect(prix("un burger me revient à 4,20 €, je veux 72 % de marge")).toContain("15,00 € HT");
    expect(prix("mon plat me revient à 5 € et je veux gagner 70 %")).toContain("16,67 € HT");
    for (const q of ["coefficient 4 sur 11 €", "si je multiplie par 4 un coût de 11 €", "11 € multiplié par 4"])
      expect(prix(q), q).toContain("44,00 € HT, soit 48,40 € TTC");
  });
  it("un cocktail se vend avec 20 % de TVA", () => {
    for (const q of [
      "un cocktail me revient à 2,40 €, je veux 65 % de marge",
      "marge de 65 % sur un cocktail à 2,40 €",
    ])
      expect(prix(q), q).toBe("Prix de vente : 6,86 € HT, soit 8,23 € TTC avec une TVA de 20 %.");
  });
  it("les trois nombres d'un coût d'extras, dans tous les ordres", () => {
    for (const q of [
      "13 € de l'heure pendant 7 heures pour 3 extras",
      "3 extras à 13 € de l'heure pendant 7 heures",
      "7 heures à 13 € de l'heure pour 3 extras",
    ])
      expect(dire(q), q).toContain("273,00 € pour 21 h");
    // Il manque un nombre, ou la question parle d'autre chose : rien n'est deviné.
    expect(calculette(normaliser("13 € de l'heure pour 3 extras"))).toBeNull();
    expect(calculette(normaliser("3 extras 7 heures à 13 € de l'heure hier soir au bar"))).toBeNull();
  });
  it("crédit, quantité à vendre, fraction", () => {
    expect(dire("Un crédit de 30 000 € sur 5 ans, ça fait combien par mois ?")).toContain(
      "500,00 € par mois sur 60 mois, sans compter",
    );
    expect(dire("crédit de 30 000 € sur 5 ans à 4 %")).toContain("552,50 € par mois");
    expect(dire("Combien de burgers à 16 € pour faire 2 000 € ?")).toContain("125 burgers");
    expect(dire("Le quart de 3 200 €")).toBe("800,00 €.");
    expect(dire("4 € fois 3,5")).toBe("4,00 € × 3,5 = 14,00 €.");
  });
});

describe("tour 37 : verres, salaires du mois et ventes répétées", () => {
  it("bouteille au verre et quantité à prévoir", () => {
    // 8 ÷ 6 = 1,33 ; ÷ 30 % = 4,44 HT ; × 1,2 = 5,33 TTC.
    expect(dire("Une bouteille à 8 € vendue au verre, quel prix ?")).toMatch(/1,33 €.*4,44 € HT, soit 5,33 € TTC/);
    expect(dire("Combien de litres pour 80 verres de 12 cl ?")).toBe("9,6 litres, soit 13 bouteilles de 75 cl.");
  });
  it("un salaire du mois : 35 × 52 ÷ 12 × 13,50", () => {
    expect(dire("35 heures à 13,50 € ça fait combien par mois ?")).toContain("2 047,50 € par mois");
    expect(dire("39 heures à 13,50 € ça fait combien par mois ?")).toContain("plus les heures au-delà de 35");
    expect(dire("Je paie 3 extras 6 heures à 14 €")).toContain("252,00 € pour 18 h");
  });
  it("des ventes par jour, ramenées au mois ou à la semaine", () => {
    expect(dire("Je vends 40 burgers par jour à 15 €, ça fait combien par mois ?")).toMatch(
      /^600,00 € par jour, soit 15 600,00 € par mois avec 26 jours ouverts, ou 18 000,00 €/,
    );
    expect(dire("Si je fais 60 couverts à 35 € par jour, combien par mois ?")).toContain("54 600,00 €");
    // Sans « par jour », le rythme n'est pas connu.
    expect(calculette(normaliser("40 burgers à 15 € ça fait combien par mois"))).toBeNull();
  });
  it("rembourser une dépense, ticket d'un service, menu rentable, tartare", () => {
    expect(dire("Combien de pizzas à 13 € pour rembourser un four de 8000 € ?")).toMatch(/^616 pizzas.*davantage/);
    expect(dire("J'ai fait 4500 € avec 120 couverts, ça fait quel ticket ?")).toContain("37,50 €");
    expect(prix("Mon menu à 22 € est-il rentable s'il coûte 7 € ?")).toContain("13,00 € HT par portion, soit 65 %");
    expect(prix("Un tartare à 6,50 € de matière, je le vends combien ?")).toContain("21,67 € HT, soit 23,84 € TTC");
  });

  it.each(["paye", "payes", "et", "ca fait", "au total"])("un mot répété se lit d'un trait : « %s »", (motRepete) => {
    const debut = performance.now();
    dire(`3 extras 6 heures à 14 € ${`${motRepete} `.repeat(40)}!x`);
    expect(performance.now() - debut).toBeLessThan(1_000);
  });

  // Audit 360°, tour 38 (C15-322) : un taux donné se juge avec le repère, sans lire les chiffres du restaurant.
  it.each([
    ["C'est normal 38 % de masse salariale ?", /au-dessus du repère courant de 35 %.*3 points de trop, soit 30,00 €/],
    ["32 % de coût matière c'est bien ?", /au-dessus du repère courant de 30 %.*2 points de trop, soit 20,00 €/],
    ["C'est normal un loyer à 12 % du chiffre ?", /repère courant de 10 %/],
    ["30 % de food cost, c'est correct ?", /^C'est juste le repère courant/],
    ["Mon personnel est à 34 %, c'est bien ?", /^C'est en dessous du repère courant de 35 %/],
  ])("%s", (q, attendu) => expect(dire(q)).toMatch(attendu));

  // Contre-audit du 25/12 (CA15-53 et CA15-55) : attendus posés à la main.
  it.each([
    ["Quel est le pourcentage de hausse entre 8 200 et 9 430 ?", /^Hausse de 15 %, soit 1 230 de plus/],
    ["De 1 200 € à 900 €, ça fait quelle baisse en % ?", /^Baisse de 25 %, soit 300 de moins/],
    ["Combien de verres de 12 cl dans une bouteille de 75 ?", /^6 verres de 12 cl/],
    ["Combien de verres dans une bouteille ?", /^6 verres de 12,5 cl dans une bouteille de 75 cl/],
    ["Mon menu de 24 à 26 € sur 300 couverts, je gagne combien ?", /^600,00 € de ventes en plus/],
    ["12 bouteilles à 8 € moins 5 %", /^91,20 €, au lieu de 96,00 €/],
    ["3 kg de bœuf à 24 € le kilo pour 15 portions", /^4,80 € la portion/],
  ])("%s", (q, attendu) => expect(dire(q)).toMatch(attendu));
  it("deux années ne sont pas deux montants", () =>
    expect(calculette(normaliser("Évolution entre 2025 et 2026"))).toBeNull());
  it.each([
    // 15 % de 1 200 = 180 ; 1 200 − 180 = 1 020, et non 1 200 − 15.
    ["1200 moins 15 %", /1 020,00/],
    ["1200 € + 20 %", /1 440,00/],
    ["1 200 + 350", /1 550,00/],
    ["12 × 14,50", /174,00/],
  ])("signes et pourcentages : %s", (q, attendu) => expect(prix(q)).toMatch(attendu));
});
