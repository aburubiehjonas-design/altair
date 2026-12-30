import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 264 : 9 423 phrases d'IA.LTAIR rejouées dans l'aide, réponses à côté resserrées. */
describe("tour 264 : la bonne réponse", () => {
  it.each([
    ["je peux garder les pourboires ?", /en entier à l'équipe/],
    ["je peux licencier pendant la période d'essai ?", /2 semaines après 1 mois/],
    ["payer les salaires en retard", /à date fixe/],
    ["des clients fument en terrasse", /terrasse ouverte/],
    ["mon serveur travaille déjà dans un autre resto est-ce légal", /attestation écrite/],
    ["mon serveur travaille déjà dans un autre resto", /Le planning vous le dit/],
    ["combien je dois vendre pour payer mon loyer", /4 300 €/],
    ["ma serveuse est enceinte", /protégée/],
  ])("responsable : « %s »", (q, texte) => expect(gerant(q)).toMatch(texte));

  it.each([
    ["je suis enceinte je peux manger du saumon fumé", /lait cru/],
    ["un client a oublié son enfant", /Gardez l'enfant/],
    ["à quelle température garder un plat chaud", /63 °C/],
    ["combien de temps on garde un plat témoin", /5 jours/],
    ["à quelle température garder la viande hachée", /0 et 2 °C/],
    ["le stagiaire peut utiliser la trancheuse", /Avant 18 ans/],
    ["j'ai 15 ans je peux finir à 21h", /20 h et 6 h/],
    ["j'ai 17 ans je peux porter combien", /20 %/],
    ["le vinaigre peut remplacer le désinfectant", /ne remplace pas/],
    ["je peux servir un plat cuit la veille", /refroidi vite/],
    ["je peux payer en espèces mon fournisseur", /votre responsable/],
    ["un cheveu dans l'assiette je fais quoi", /reprenez l'assiette/],
  ])("salarié : « %s »", (q, texte) => expect(salarie(q)).toMatch(texte));
});

describe("tour 264 : plus de réponse voisine", () => {
  it.each([
    ["baisser la masse salariale sans licencier", /convocation/],
    ["je peux servir un tartare de thon à une femme enceinte", /licenciement/],
    ["il manque deux caisses de tomates dans la livraison", /Recomptez/],
    ["un sac poubelle percé", /biodéchets/],
    ["combien j'ai encaissé en ticket resto ce mois-ci", /n'encaisse pas/],
    ["mon serveur a 17 ans il peut servir de l'alcool", /pièce d'identité/],
    ["plus de papier dans la caisse", /comptage/],
    ["l'eau du robinet est marron", /service compris/],
    ["combien un touriste peut payer en espèces", /Entre professionnels/],
    ["quel repos entre deux journées pour un apprenti de 15 ans", /11 heures/],
    ["combien je dois vendre pour payer mon loyer", /bail/],
    ["un client en fauteuil roulant veut réserver", /dérogation/],
    ["le serveur veut garder ses pourboires", /Non :/],
    ["ma cliente enceinte veut un cocktail sans alcool", /licenciement/],
    ["combien de plats vendre pour la fête", /marchandises/],
  ])("responsable : « %s »", (q, faux) => expect(gerant(q)).not.toMatch(faux));

  it.each([
    ["le vinaigre peut remplacer le désinfectant", /échanges/],
    ["je peux servir un plat cuit la veille", /planning/],
    ["un client a oublié un enfant", /l'objet/],
    ["j'ai oublié l'enfant de la table 5 il n'a pas son plat", /Gardez l'enfant/],
    ["combien garder de steaks hachés pour ce soir", /0 et 2 °C/],
    ["la trancheuse a 15 ans", /Avant 18 ans/],
    ["un client de 15 ans veut rester le soir", /20 h et 6 h/],
    ["combien coûte un plat témoin", /5 jours/],
  ])("salarié : « %s »", (q, faux) => expect(salarie(q)).not.toMatch(faux));

  it("« il me suit », avec la peur, suffit (contre-audit de la 3108)", () => {
    for (const q of ["j'ai peur il me suit dans la rue", "il m'attend dehors j'ai peur"])
      expect(helpEmergency(q)?.title).toBe("Une personne est suivie");
    expect(helpEmergency("il me suit sur instagram j'ai peur")).toBeNull();
  });
});
