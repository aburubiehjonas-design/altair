import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 260 : une personne enfermée au froid, dite sans le mot « enfermé ». */
describe("tour 260 : une personne qui ne peut plus sortir", () => {
  it.each([
    "la porte de la chambre froide est fermée sur moi",
    "la porte du congélateur s'est refermée sur lui",
    "la porte s'est fermée derrière moi dans la chambre froide",
    "je peux plus sortir du frigo",
    "je n'arrive pas à sortir de la chambre froide",
    "quelqu'un est resté dans la chambre froide",
    "je suis coincé dans le frigo",
    "coincé dans la réserve",
    "je suis bloquée dans les toilettes",
    "la poignée de la chambre froide ne marche plus et je suis dedans",
    "on entend taper dans la chambre froide",
    "quelqu'un tape à la porte de la chambre froide",
  ])("« %s » : le 18 ou le 112", (q) => {
    expect(helpEmergency(q)?.title).toBe("Une personne enfermée");
    expect(helpEmergency(q)?.numbers).toEqual(expect.arrayContaining(["18", "112"]));
  });

  it.each([
    "la porte de la chambre froide ferme mal",
    "la chambre froide est fermée à clé",
    "la porte du restaurant s'est refermée derrière moi",
    "je suis coincé dans les bouchons",
    "comment sortir un produit de la chambre froide",
    "je n'arrive pas à sortir le bac du congélateur",
    "une bouteille est coincée dans le congélateur",
    "le tiroir est bloqué dans le frigo",
    "le plat est resté dans le frigo toute la nuit",
    "j'ai fermé la réserve derrière moi",
    "quelqu'un tape à la porte des toilettes",
    "le stock est bloqué dans la réserve",
  ])("« %s » : aucune urgence", (q) => expect(helpEmergency(q)).toBeNull());

  it("enfermé dans le restaurant, ou dehors", () => {
    expect(salarie("je suis enfermé dans le resto")).toMatch(/issue de secours/);
    expect(salarie("je suis enfermé dehors")).toMatch(/forcer la porte/);
  });
});

describe("tour 260 : qui demande le mot de passe", () => {
  it.each([
    ["le wifi demande mon mot de passe", /ne connaît pas le mot de passe du wifi/],
    ["la tablette demande mon mot de passe", /code créé dans ALTAIR/],
    ["altair me demande mon mot de passe", /page de connexion/],
    ["j'ai reçu un mail altair qui demande mon mot de passe", /arnaque/],
    ["mon chef demande mon mot de passe", /Ne le donnez à personne/],
  ])("« %s »", (q, texte) => expect(salarie(q)).toMatch(texte));
});

describe("tour 260 : gobelets jetables", () => {
  it.each(["gobelets en plastique autorisés ?", "je peux encore utiliser des gobelets en carton"])("« %s »", (q) =>
    expect(gerant(q)).toMatch(/1er janvier 2030/),
  );
  it("commander des gobelets reste une commande", () => expect(gerant("commander des gobelets")).not.toMatch(/2030/));
});

/** Tour 261 : d'autres urgences, dites sans le mot attendu, et les phrases voisines qui n'en sont pas. */
describe("tour 261 : urgences dites autrement", () => {
  it.each([
    ["il a la main dans le hachoir", "Une personne prise dans une machine"],
    ["le doigt est parti dans la trancheuse", "Une personne prise dans une machine"],
    ["il a un côté qui bouge plus", "Une personne va très mal"],
    ["un client s'est cogné la tête et il vomit", "Une personne va très mal"],
    ["un client a fait une crise et il tremble par terre", "Une personne va très mal"],
    ["le bébé est tout mou", "Une personne va très mal"],
    ["il a avalé du détergent", "Un produit chimique avalé, respiré ou reçu"],
    ["j'ai du produit four sur les mains ça brûle", "Un produit chimique avalé, respiré ou reçu"],
    ["j'ai mal à la tête et tout le monde aussi dans la cuisine", "Monoxyde de carbone possible"],
    ["il y a un homme qui suit ma serveuse", "Une personne est suivie"],
    ["un type attend ma serveuse à la sortie", "Une personne est suivie"],
  ])("« %s » → %s", (q, titre) => expect(helpEmergency(q)?.title).toBe(titre));

  it.each([
    "il faut pas mettre la main dans le hachoir",
    "il a les mains dans la farine",
    "un client me suit sur instagram",
    "un homme attend ma serveuse pour commander",
    "je commande du produit four",
    "où ranger le détergent",
    "le pain est tout mou",
    "le frigo a un côté qui ne marche plus",
    "le serveur fait une crise pour ses congés",
  ])("« %s » : aucune urgence", (q) => expect(helpEmergency(q)).toBeNull());
});

/** Contre-audit de la 3102 : le danger le plus grave passe avant, et les phrases de tous les jours ne crient pas au danger. */
describe("contre-audit de la 3102", () => {
  it.each([
    ["je suis coincé dans la cave il y a le feu", /feu/i],
    ["on arrive plus à sortir de la cave il y a de la fumée", /feu|fumée|sortir/i],
    ["il y a le feu et le commis est resté dans la réserve", /feu/i],
    ["mon collègue est resté dans la cave il respire plus", /ne réagit plus/],
    ["mon collègue est enfermé dans la chambre froide et il respire plus", /ne réagit plus/],
    ["il a avalé du détergent et il ne respire plus", /ne réagit plus/],
    ["la poignée intérieure est cassée et je suis dedans", /enfermée/],
    ["un homme me suit jusqu'à chez moi", /suivie/],
  ])("« %s » → %s", (q, titre) => expect(helpEmergency(q)?.title).toMatch(titre));

  // Deux dangers dans la même phrase : jamais de silence.
  it.each(
    [
      "je suis coincé dans la cave",
      "le commis est enfermé dans la chambre froide",
      "on peut plus sortir de la réserve",
      "un client est bloqué dans les toilettes",
      "la porte du congélateur s'est refermée sur lui",
    ].flatMap((ou) => [
      [`${ou} et il y a le feu`, /feu/i],
      [`${ou} et il y a de la fumée`, /feu|fumée/i],
      [`${ou} et il ne respire plus`, /ne réagit plus/],
      [`${ou} et il est inconscient`, /ne réagit plus/],
      [`${ou} et ça sent le gaz`, /gaz/],
      [`${ou} et il saigne beaucoup`, /saigne/],
      [`${ou} et il s'est brûlé`, /./],
      [`${ou} et il a fait un malaise`, /./],
    ]),
  )("« %s » → %s", (q, titre) => expect(helpEmergency(q as string)?.title ?? "").toMatch(titre as RegExp));

  it.each([
    "un client fait une crise à cause des arachides",
    "une cliente fait une crise parce qu'elle a mangé des noix",
    "il fait une crise pour respirer",
    "ma serveuse fait une crise de nerfs",
  ])("« %s » : une consigne", (q) => expect(helpEmergency(q)).not.toBeNull());

  it.each([
    "un client attend une serveuse depuis 20 minutes",
    "le client attend notre commis depuis longtemps",
    "un client attend la serveuse devant le comptoir",
    "un client attend la serveuse dehors en terrasse",
    "l'homme de ménage attend ma collègue à la sortie du métro",
    "mon client me suit partout avec ses mails",
    "le serveur est resté dans la réserve pour compter",
    "la porte de la réserve est fermée derrière moi",
    "un collègue est tout mou aujourd'hui",
    "il a un côté qui ne bouge plus sur le rideau",
    "il a les mains dans le pétrin toute la journée",
    "un client fait une crise pour l'addition",
  ])("« %s » : aucune urgence", (q) => expect(helpEmergency(q)).toBeNull());
});

/** Tour 262 : les restes du contre-audit de la 3102. */
describe("tour 262", () => {
  it.each([
    ["je peux pas sortir de la réserve ça brûle", /feu/i],
    ["ma serveuse a peur, il y a un homme qui l'attend dehors", /suivie/],
    ["il a reçu de la javel dans les yeux et il y a le feu", /feu/i],
    ["il a bu du déboucheur et il convulse", /très mal/],
    ["un client fait une crise à cause des noix et du retard", /./],
  ])("« %s » → %s", (q, titre) => expect(helpEmergency(q)?.title ?? "").toMatch(titre));
  it.each([
    "la poignée du four est cassée je suis à l'intérieur du restaurant",
    "un client fait une crise à cause du retard",
    "mon commis a peur du contrôle",
    "j'ai peur que le client attende dehors",
  ])("« %s » : aucune urgence", (q) => expect(helpEmergency(q)).toBeNull());
});

/** Tour 263 : nouveautés des versions 0.3528 à 0.3538. */
describe("tour 263", () => {
  it.each([
    ["c'est quoi prêt dans le tableau du mois", /autre de vos restaurants/],
    ["mon salarié est déjà prévu dans l'autre restaurant", /11 h de repos/],
    ["mon commis travaille déjà dans deux restaurants", /11 h de repos/],
    ["ma photo est incomplète", /pas arrivée en entier/],
    ["c'est quoi prévue le sur mes photos", /vraiment paru/],
    ["la part mutuelle payée par le restaurant", /moitié/],
    ["je vois que 50 nettoyages", /pages de 50/],
  ])("« %s »", (q, texte) => expect(gerant(q)).toMatch(texte));
  it("ce qui est parti au comptable, côté salarié", () =>
    expect(salarie("on a envoyé quoi au comptable pour moi")).toMatch(/Ma paie/));
  it("les phrases voisines gardent leur guide", () => {
    expect(gerant("la photo de la facture est illisible")).not.toMatch(/pas arrivée/);
    expect(gerant("il me reste que 50 couverts")).not.toMatch(/pages de 50/);
  });
});

describe("contre-audit de la 3108 : une réponse sûre d'elle ne parle pas à côté", () => {
  const TOUR_263 = /autre de vos restaurants|pas arrivée en entier|vraiment paru|pages de 50/;
  it.each([
    "pourquoi mon planning n'est pas prêt",
    "pourquoi le planning n'est jamais prêt à temps",
    "photo de la carte d'identité illisible",
    "la photo du bon de livraison est illisible",
    "photo de réception abîmée",
    "la photo du salarié est incomplète",
    "la livraison est prévue le lundi avec photo",
    "la photo de nettoyage est prévue le lundi",
    "on a commandé seulement 50 lignes",
    "seulement 50 lignes dans l'export",
    "je n'ai que 50 lignes de facture",
  ])("« %s »", (q) => expect(gerant(q)).not.toMatch(TOUR_263));
  it.each(["qui a envoyé mes heures au comptable", "est-ce que mes heures sont transmises au cabinet comptable"])(
    "« %s » → Ma paie",
    (q) => expect(salarie(q)).toMatch(/Ma paie/),
  );
  it.each(["j'ai donné mon RIB au comptable", "mon fournisseur a donné la facture au comptable"])(
    "« %s » : pas Ma paie",
    (q) => expect(salarie(q)).not.toMatch(/Ma paie/),
  );
  it("la peur d'un chien n'appelle pas le 17", () =>
    expect(helpEmergency("mon commis a peur du chien qui traîne dehors")).toBeNull());
});
