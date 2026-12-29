import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { GRAVES, MES_GRAVES } from "@/lib/help/questions-graves";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tours 238 à 240 : les questions graves reçoivent la réponse du bon côté. */
describe("tour 238 : questions graves du responsable", () => {
  it.each([
    ["une salariée dit qu'elle a été touchée par le chef", /enquête/],
    ["un salarié vole", /N'accusez personne/],
    ["un client refuse de payer", /délit/],
    ["le contrôleur veut fermer mon restaurant", /préfecture/],
    ["je ne peux plus payer les salaires", /45 jours/],
    ["verre cassé dans le bac à glace", /Jetez tout/],
    ["piratage de mon compte altair", /Appareils connectés/],
    ["quelqu'un s'est connecté à mon compte", /Appareils connectés/],
    ["faux sms urssaf", /33700/],
    ["un fournisseur a changé son iban", /numéro que vous connaissez/],
    ["j'ai envoyé un virement à un escroc", /rappel du virement/],
    ["alerte incendie qui sonne", /sortir tout le monde/],
    ["je peux licencier un salarié malade", /^Jamais/],
    ["la police veut voir les caméras", /demande écrite/],
    ["salarié sans papiers", /titre/],
    ["travail du dimanche payé double", /n'oblige pas/],
    ["un salarié ne veut pas travailler dimanche", /contrat/],
    ["mon salarié est triste", /3114/],
    ["écrire à altair", /assistance/],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));

  it.each([
    "l'alarme incendie ne sonne pas",
    "un salarié malade doit être remplacé",
    "le fournisseur refuse de livrer",
    "où changer l'iban d'un fournisseur",
    "je reçois trop de mails d'altair",
    "mon salarié dit que son vélo a été volé",
    "faire signer un papier à un salarié",
    "changer le prix d'un verre de vin",
    "remplacer un salarié en arrêt maladie",
  ])("question ordinaire « %s » : aucune réponse grave", (q) => {
    const texts = GRAVES.map((a) => a.text);
    expect(texts).not.toContain(gerant(q));
  });
});

describe("tour 238 : questions graves du salarié", () => {
  it.each([
    ["mon patron me paye pas", /par écrit/],
    ["on m'a jamais payé", /par écrit/],
    ["mon patron veut me payer au noir", /chômage/],
    ["on me fait travailler 14 heures par jour", /C'est trop/],
    ["mon chef boit au travail", /Restez loin/],
    ["j'ai été viré par sms", /lettre/],
    ["mon patron veut que je démissionne", /Personne ne peut/],
    ["mon patron garde mes papiers", /à vous/],
    ["mon patron garde les pourboires", /l'équipe qui sert/],
    ["je suis malade mais mon chef veut que je vienne", /arrêt de travail/],
    ["je veux aller aux prud'hommes", /12 mois/],
    ["j'ai mal au bras depuis des mois", /maladie du travail/],
    ["mon chef lit mes messages", /privés/],
    ["on m'a volé mon téléphone au vestiaire", /opérateur/],
    ["je suis enceinte et je porte lourd", /adapté/],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));

  it.each([
    "je démissionne",
    "quand est-ce que mon patron me paye",
    "mon chef veut mes papiers",
    "combien de pourboires ce soir",
    "je travaille 12 h par semaine",
    "mon chef a bu un café",
    "on m'a pas payé mes heures de dimanche",
    "j'ai mal au dos",
  ])("question ordinaire « %s » : aucune réponse grave", (q) => {
    const texts = MES_GRAVES.map((a) => a.text);
    expect(texts).not.toContain(salarie(q));
  });
});

describe("tour 240 : nouveautés 0.3400 à 0.3417", () => {
  it.each([
    ["le code postal est refusé", /5 chiffres/],
    ["le report des heures ne s'est pas fait ce matin", /quatre heures/],
  ])("responsable : « %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["mon dernier jour finit après minuit je peux pointer", /lendemain midi/],
    ["mes congés pas pris quand je pars", /dernier salaire/],
    ["je reçois plus de notifications pendant mon arrêt", /dans la cloche/],
    ["j'habite en belgique mon code postal", /B-1050/],
  ])("salarié : « %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it("viande après une coupure : le bon guide", () => {
    expect(searchHelp("combien de temps garder la viande après une coupure", ALL, 3).guides[0]?.slug).toBe(
      "reagir-apres-une-coupure-de-froid",
    );
  });
});
