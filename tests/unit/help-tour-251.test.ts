import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 251 : restes de la relecture de la PR 3044, et 55 nouvelles questions. */
describe("tour 251 : questions du responsable", () => {
  it.each([
    ["mon plongeur a tapé un livreur", /victime/],
    ["le chef a mis un coup de poing au serveur contre la porte", /accident du travail/],
    ["chèque vacances pour l'équipe", /auprès de l'ANCV/],
    ["accepter les chèques vacances", /convention/],
    ["comment calculer les congés d'un temps partiel", /2,5 jours/],
    ["le client veut parler au patron", /à l'écart/],
    ["une réservation ne vient pas", /Non venue/],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["je peux fermer le 1er mai", /ouvrir seul/],
    ["installer altair sur la tablette de la terrasse dehors", /mairie/],
    ["mettre le menu sur l'ardoise dehors", /mairie/],
    ["la bouteille de gaz du client est finie", /emporter/],
  ])("pas de réponse à côté : « %s »", (q, no) => expect(gerant(q)).not.toMatch(no));
});

describe("tour 251 : questions du salarié", () => {
  it.each([
    ["je bois trop, j'ai un problème d'alcool", /0 980 980 930/],
    ["je me drogue", /0 800 23 13 13/],
    ["mon bulletin a une erreur", /3 ans/],
    ["le métro est en grève", /justificatif/],
    ["où je trouve les allergènes", /Ne devinez jamais/],
    ["je vais avoir combien ce mois", /salaire net/],
    ["je suis allergique au latex", /gants adaptés/],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it.each([
    ["où je vois ma cotisation retraite", /info-retraite/],
    ["mon chef part à la retraite", /info-retraite/],
    ["ça sent mauvais sous l'évier", /seul à seul/],
    ["j'ai fini de laver les toilettes je le note où", /contrat/],
    ["quand je vais avoir ma paie du mois", /salaire net/],
  ])("pas de réponse à côté : « %s »", (q, no) => expect(salarie(q)).not.toMatch(no));
});

describe("tour 252 : planning, chômage et papiers à signer", () => {
  it.each([
    ["suis-je déclaré", /DPAE/],
    ["comment avoir le chômage", /6 mois/],
    ["je veux refuser de signer", /jamais obligé/],
    ["je veux mon certificat de travail", /dernier jour/],
    ["mon responsable ne répond pas", /message daté/],
    ["je veux démissionner", /./],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it.each([
    ["écrire un mot pour le jour sur le planning", "ecrire-une-note-du-jour"],
    ["qu'est-ce qu'il faut vérifier avant de publier le planning", "publier-le-planning"],
    ["un salarié veut travailler moins", "faire-un-avenant"],
  ])("« %s » ouvre le bon guide", (q, slug) => expect(searchHelp(q, ALL, 3).guides[0]?.slug).toBe(slug));
});
