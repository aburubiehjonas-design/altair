/** IA.LTAIR : une question redite autrement, et les mots de la question que la réponse n'utilise pas (CA15-35 à CA15-41). */
import { describe, expect, it } from "vitest";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { direPaiement, motsOublies, signalerOublis } from "@/lib/ialtair/mots-oublies";
import type { Bloc } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { direTendance } from "@/lib/ialtair/tendance";
import { normaliser } from "@/lib/ialtair/texte";

const relu = (q: string) => relireRaccourci(normaliser(q));
const dit = (sujet: Bloc["sujet"], titre: string, texte: string, plus: Partial<Bloc> = {}): Bloc => ({
  sujet,
  titre,
  portee: null,
  texte,
  certitude: "sure",
  ...plus,
});

describe("mots de la question absents de la réponse", () => {
  const ventes = dit("ca", "Chiffre d'affaires", "1 000 € HT.", {
    points: ["Couverts +4 % par rapport au mois d'avant."],
  });

  it("le dit en tête et ne se présente plus comme sûre", () => {
    const [b] = signalerOublis("combien pese le vin", [ventes]);
    expect(b!.texte).toBe("Je n'ai pas su tenir compte de « vin » : voici ce que j'ai de plus proche. 1 000 € HT.");
    expect(b!.certitude).toBe("partielle");
  });
  it("un point sur l'écart des couverts ne donne pas leur nombre", () => {
    expect(motsOublies("couverts de novembre", [ventes])).toEqual(["couverts"]);
    expect(motsOublies("couverts de novembre", [dit("couverts", "Couverts et ticket moyen", "410 couverts.")])).toEqual(
      [],
    );
  });
  it("une liste de contrôles qui cite les frigos ne donne pas leurs degrés", () => {
    const controles = dit("haccp", "HACCP aujourd'hui", "3 contrôles à faire.", {
      tableau: { colonnes: ["Contrôle"], lignes: [["Frigos (intérieur)"]] },
    });
    expect(motsOublies("un frigo est monte trop haut", [controles])).toEqual(["frigo"]);
    expect(motsOublies("les releves des frigos sont faits", [controles])).toEqual([]);
  });
  it("laisse une réponse qui reprend le mot, un refus, ou ce que la personne écarte", () => {
    const vin = dit("ca", "Ventes : vin", "20 vendus.");
    expect(signalerOublis("ventes de vin", [vin])).toEqual([vin]);
    expect(motsOublies("ventes hors cafe", [ventes])).toEqual([]);
    expect(motsOublies("ventes de vin", [dit("refus", "Ventes", "Pas d'accès.")])).toEqual([]);
  });
  it("retrouve le nom d'une personne", () => {
    expect(motsOublies("heures de alex", [dit("absences", "Heures", "120 h en tout.")], ["Alex"])).toEqual(["Alex"]);
    expect(motsOublies("heures de alex", [dit("absences", "Heures", "Alex Fictif : 12 h.")], ["Alex"])).toEqual([]);
  });
});

describe("une même demande, plusieurs façons de la dire", () => {
  it.each([
    ["Est-ce qu'un frigo a dépassé la limite ?", "temperatures relevees"],
    ["Des soucis de froid ces derniers jours ?", "temperatures relevees des 7 derniers jours"],
    ["Mon congélateur va bien ?", "temperature du congelateur"],
    ["Le vin se vend mieux quel jour", "quel jour on vend le plus de vin"],
    ["Quel jour les desserts se vendent le moins en novembre", "quel jour on vend le moins de desserts en novembre"],
    ["Combien pèse le vin dans mes ventes de novembre", "part de vin dans le ca en novembre"],
    ["Compare les formules de novembre et d'octobre", "difference ventes de formules entre novembre et octobre"],
    ["Si je sers 8 formules midi de plus par jour", "si je vends 8 formules midi de plus par jour"],
    ["Si j'ajoute 5 cocktails par soir", "si je vends 5 cocktails de plus par jour"],
    ["20 cafés en plus par jour ça me ferait combien", "si je vends 20 cafes en plus par jour"],
    ["Mes achats alimentaires de novembre", "combien j ai depense en nourriture en novembre"],
    ["Couverts de novembre 2025", "combien de couverts en novembre 2025"],
    ["Quelle charge a le plus baissé", "quelles charges ont baisse"],
    ["Quelle dépense a explosé ce mois-ci", "quelles charges ont augmente ce mois ci"],
    ["Quelles pannes sont ouvertes", "materiel en panne"],
    ["On est fermés quand", "prevision fermeture des 30 prochains jours"],
    ["Quels jours on ferme en janvier", "prevision fermeture en janvier"],
  ])("%s", (question, attendu) => {
    expect(relu(question)).toBe(attendu);
  });
  it("garde une question de frigo qui parle d'autre chose", () => {
    for (const q of ["le frigo est en panne", "quand nettoyer le frigo", "prix d un frigo"])
      expect(relu(q)).not.toMatch(/^temperature/);
  });
});

describe("suites", () => {
  const avant = {
    sujets: ["absences"] as const,
    question: "heures de lou en decembre",
    quand: "decembre",
    produit: null,
  };
  it("« et en tout ? » après une personne : toute l'équipe", () => {
    expect(relireSuite("et en tout", avant)).toBe("combien d heures travaillees decembre");
  });
  it("« par ticket moyen » après les établissements : chacun encore", () => {
    expect(
      relireSuite("par ticket moyen", {
        ...avant,
        sujets: ["ca"],
        question: "classe les etablissements par chiffre",
        quand: "",
      }),
    ).toBe("ticket moyen par restaurant");
  });
});

describe("tour 32 : pertes, paiements, métiers et sens d'une évolution (CA15-42 à CA15-46)", () => {
  it.each([
    ["Combien j'ai jeté ce mois-ci", "gaspillage ce mois ci"],
    ["On a perdu combien en stock", "gaspillage"],
    ["On jette trop de pain", "gaspillage"],
    ["Commande en attente de livraison", "mes commandes pas encore recues"],
    ["Nettoyage fait hier soir ?", "la cuisine a ete nettoyee hier"],
    ["Combien me coûte la plonge", "masse salariale"],
    ["Combien coûtent les cuisiniers en novembre", "masse salariale en novembre"],
    ["Combien coûte le barman par mois", "combien coute un serveur par mois"],
    ["Combien je paie mon cuisinier", "combien gagne mon cuisinier"],
    ["Combien je paie Metro", "combien j ai depense chez metro"],
    ["Mon assurance est payée en novembre ?", "charge assurance en novembre"],
    ["Combien de serveurs j'ai", "combien de salaries en salle"],
    ["Compare novembre à novembre dernier", "ca de novembre par rapport a l an dernier"],
    ["Yanis a droit à combien de congés", "combien de jours de conges reste a yanis"],
  ])("« %s »", (question, attendue) => expect(relu(question)).toBe(attendue));

  it.each(["Je paie combien d'impôts", "Prix du beurre", "Combien de serveurs demain", "J'ai perdu combien hier"])(
    "« %s » n'est pas détournée",
    (q) => expect(relu(q)).not.toMatch(/gaspillage|masse salariale|effectif en|chez/),
  );

  const loyer = dit("charges", "Charges", "Loyer : 1 000 € HT.");
  it("un montant de charge ne dit pas qu'elle est payée", () => {
    const [b] = direPaiement("le loyer est paye", [loyer]);
    expect(b!.texte).toMatch(/^Je ne sais pas si c'est payé : .* Loyer : 1 000 € HT\.$/);
    expect(b!.certitude).toBe("partielle");
    expect(direPaiement("quand est paye le loyer", [loyer])[0]!.texte).toMatch(
      /^Je ne connais pas la date du paiement/,
    );
    expect(direPaiement("combien de loyer j ai paye", [loyer])).toEqual([loyer]);
    expect(direPaiement("le loyer", [loyer])).toEqual([loyer]);
  });

  const ca = (ecart: string) =>
    dit("ca", "CA", "1 000 € HT.", { points: [`CA HT ${ecart} % par rapport au mois d'avant.`] });
  it.each([
    ["+4,0", "Vos ventes sont en hausse : +4,0 % par rapport au mois d'avant. 1 000 € HT."],
    ["−4,0", "Vos ventes sont en baisse : −4,0 % par rapport au mois d'avant. 1 000 € HT."],
    ["0,0", "Vos ventes sont stables : 0,0 % par rapport au mois d'avant. 1 000 € HT."],
  ])("le sens vient de la comparaison déjà calculée (%s)", (ecart, texte) =>
    expect(direTendance("mes ventes baissent", [ca(ecart)])[0]!.texte).toBe(texte),
  );
  it("le ticket moyen, un produit, et les questions qu'il ne faut pas toucher", () => {
    const couverts = dit("couverts", "Couverts", "410 couverts.", {
      points: ["Couverts +4,0 % par rapport au mois d'avant.", "Ticket moyen −2,0 % par rapport au mois d'avant."],
    });
    expect(direTendance("mon ticket moyen baisse depuis quand", [couverts])[0]!.texte).toBe(
      "Votre ticket moyen est en baisse : −2,0 % par rapport au mois d'avant. 410 couverts. Pour voir depuis quand, demandez « Ticket moyen mois par mois ».",
    );
    const vin = dit("ca", "Ventes : vin", "12 vendus.", { points: ["Ventes +20,0 % par rapport au mois d'avant."] });
    expect(direTendance("mes ventes de vin baissent", [vin])[0]!.texte).toMatch(/^Ces ventes sont en hausse/);
    // « Pourquoi mes ventes baissent ? » alors qu'elles montent : la réponse le corrige d'abord (tour 36).
    expect(direTendance("pourquoi mes ventes baissent", [ca("+4,0")])[0]!.texte).toMatch(/^Vos ventes sont en hausse/);
    for (const q of ["ca de novembre", "si mes ventes baissent de 5 %"])
      expect(direTendance(q, [ca("+4,0")]), q).toEqual([ca("+4,0")]);
  });
  it("« mieux que d'habitude ? » : le sens, d'après le sujet de la réponse", () => {
    expect(direTendance("c est mieux que d habitude", [ca("+4,0")])[0]!.texte).toMatch(
      /^Vos ventes sont en hausse : \+4,0 %/,
    );
  });
  it("la nuit n'est pas le relevé de la veille au soir", () => {
    const releve = dit("haccp", "Températures : chambre", "2,5 °C, relevé hier à 18:48. C'est dans les limites.");
    expect(motsOublies("la chambre froide a tenu cette nuit", [releve])).toEqual(["cette nuit"]);
    expect(motsOublies("la chambre froide a tenu hier", [releve])).toEqual([]);
  });
  it("un montant ou un taux écrit doit se retrouver dans la réponse", () => {
    const paie = dit("personnel", "Masse salariale", "Le personnel a coûté 64 485,43 €, soit 34,2 % du CA.");
    expect(motsOublies("un salarie a 2000 € ca coute combien", [paie])).toEqual(["2000 €"]);
    expect(motsOublies("mes salaires depassent 35 %", [paie])).toEqual(["35 %"]);
    const seuil = dit("seuil", "Ventes pour financer 2 000,00 €", "Il faut environ 3 199,49 € de ventes.");
    expect(motsOublies("combien vendre pour payer 2000 €", [seuil])).toEqual([]);
    expect(motsOublies("combien coute le gaz par jour", [dit("charges", "Charges", "Gaz : 600 €.")])).toEqual([
      "par jour",
    ]);
  });
  it("un métier que la réponse ne sépare pas est dit", () => {
    const tous = dit("personnel", "Masse salariale", "Le personnel a coûté 1 000 €.");
    expect(motsOublies("combien me coutent les serveurs", [tous])).toEqual(["serveurs"]);
    expect(motsOublies("combien me coute la plonge", [tous])).toEqual(["plonge"]);
    expect(motsOublies("combien me coute le personnel", [tous])).toEqual([]);
  });
});
