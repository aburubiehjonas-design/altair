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
    ["des clients fument en terrasse", /10 mètres/],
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

  it("« Reste de l'an dernier (N-1) » : le nom affiché dans Absences depuis la 0.3540", () =>
    expect(salarie("je vais perdre mes congés")).toMatch(/Reste de l'an dernier \(N-1\)/));
});

describe("tour 265 : « il me suit », avec la peur, suffit (contre-audit de la 3108)", () => {
  it.each([
    ["j'ai peur il me suit dans la rue", "Une personne est suivie"],
    ["il me suit j'ai peur", "Une personne est suivie"],
    ["un client me suit j'ai peur", "Une personne est suivie"],
    ["elle me suit depuis le métro j'ai peur", "Une personne est suivie"],
    ["ils m'attendent dehors j'ai peur", "Une personne est suivie"],
    ["il me suit et il a un couteau j'ai peur", "Une personne violente"],
    ["il me suit dans la rue j'ai peur il y a le feu", "Un feu en cuisine"],
    ["il me suit dehors elle ne respire plus j'ai peur", "Une personne ne réagit plus"],
    ["j'ai peur il me suit dans la chambre froide la porte est bloquée", "Une porte de chambre froide bloquée"],
  ])("« %s »", (q, titre) => expect(helpEmergency(q)?.title).toBe(titre));

  it.each([
    "il me suit sur instagram j'ai peur",
    "il me suit partout en cuisine j'ai peur de mal faire",
    "le chef me suit j'ai peur de me tromper",
    "il m'attend pour l'entretien j'ai peur",
    "mon responsable il me suit bien au début j'avais peur",
    "j'ai peur de rater le livreur il m'attend dehors",
    "le chien me suit j'ai peur",
    "mon mari m'attend dehors",
  ])("rien pour « %s »", (q) => expect(helpEmergency(q)).toBeNull());
});

describe("contre-audit de la 3114", () => {
  it.each([
    "servir un plat fait hier resté dehors toute la nuit",
    "je peux servir un plat cuit hier qui sent bizarre",
    "réchauffer un plat cuit la veille resté sur le feu",
    "servir un poulet cuit la veille gardé hors du frigo",
    "je peux servir la sauce faite hier oubliée sur le plan de travail",
    "je peux réchauffer le riz cuit hier le frigo est tombé en panne",
    "je peux manger la viande cuite hier elle est gluante",
  ])("jamais « oui » : « %s »", (q) => expect(salarie(q)).toMatch(/ne le servez pas/));

  it.each([
    ["un client a oublié son bébé dans la voiture au soleil", "Un enfant seul dans une voiture"],
    ["un bébé seul dans une voiture", "Un enfant seul dans une voiture"],
    ["un enfant enfermé dans une voiture en plein soleil", "Un enfant seul dans une voiture"],
    ["bébé enfermé dans la voiture il ne respire plus", "Une personne ne réagit plus"],
    ["enceinte j'ai mangé un fromage au lait cru j'ai de la fièvre", "Une femme enceinte a de la fièvre"],
    ["enceinte avec de la fièvre et je saigne", "Une femme enceinte saigne ou a mal au ventre"],
    ["j'ai mis du vinaigre et de la javel", "De la javel mélangée à un autre produit"],
    ["j'ai mélangé javel et vinaigre je respire mal", "Un produit chimique avalé, respiré ou reçu"],
  ])("consigne : « %s »", (q, titre) => {
    const e = helpEmergency(q);
    expect(e?.title).toBe(titre);
    expect(e?.numbers.length).toBeGreaterThan(0);
  });

  it.each([
    "j'ai oublié les clés de mon fils dans la voiture",
    "un client a oublié le siège bébé dans la voiture",
    "arrêt pour fièvre salariée enceinte",
    "j'ai commandé de la javel et du vinaigre",
    "le barbecue fume en terrasse",
  ])("pas d'alerte : « %s »", (q) => expect(helpEmergency(q)).toBeNull());

  it("le droit : congés payés et apprentissage", () => {
    for (const dit of [gerant, salarie])
      expect(dit("travailler dans un autre restaurant pendant mes congés j'ai le droit")).toMatch(/^Non : pendant/);
    expect(gerant("virer un apprenti pendant la période d'essai")).toMatch(/45 premiers jours/);
    expect(gerant("licencier un serveur pendant la période d'essai")).toMatch(/2 semaines après 1 mois/);
  });

  it.each([
    ["remplacer le vinaigre dans une sauce", /désinfectant|échanges/],
    ["utiliser le planning fait hier", /refroidi/],
    ["un client a oublié son fils de chargeur", /Gardez l'enfant/],
    ["un client a oublié son fil de chargeur", /Gardez l'enfant/],
    ["le barbecue fume en terrasse", /interdit/],
  ])("hors sujet : « %s »", (q, faux) => expect(salarie(q)).not.toMatch(faux));
});
