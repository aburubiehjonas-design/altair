import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";
import { knownRule } from "@/lib/help/regle-connue";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);

/** Audit 360°, chantier 17, tour 258 : 111 questions jamais posées, dont des phrases mal écrites. */
describe("tour 258 : côté responsable", () => {
  it.each([
    ["le livreur veut du liquide", /1 000 €/],
    ["je veux plus commander chez ce fournisseur", /Archivez-le/],
    ["salarié en prison", /avocat/],
    ["salarié qui sent mauvais", /seul à seul/],
    ["je soupçonne un arrêt maladie bidon", /contre-visite/],
    ["payer l'urssaf", /ne paie pas l'Urssaf/],
    ["déclarer la tva", /impots\.gouv\.fr/],
    ["incendie que faire après", /assurance/],
    ["paille en plastique", /interdits depuis 2021/],
    ["dératisation combien de fois", /Aucun texte/],
    ["menu enfant obligatoire", /votre choix/],
    ["fermer définitivement mon restaurant", /guichet unique/],
    ["combien de jours de vacances pour mes salariés", /30 jours/],
  ])("« %s »", (q, texte) => expect(gerant(q).missing).toMatch(texte));

  it("la contre-visite est permise partout, Alsace-Moselle comprise (loi du 25 juin 2026)", () =>
    expect(gerant("un salarié en arrêt travaille ailleurs").missing).not.toMatch(/Alsace/));

  it.each([
    ["mon patissier arrete dans deux semaine", "enregistrer-un-depart"],
    ["commander chez un fournisseur", "passer-une-commande"],
    ["mon score hygiène", "lire-ses-controles-officiels"],
    ["le poisson sent mauvais", "controler-une-livraison"],
  ])("« %s » → %s", (q, slug) => expect(gerant(q).guides[0]?.slug).toBe(slug));

  it("« mon fils peut-il m'aider » donne la règle de l'aide familiale", () =>
    expect(knownRule("mon fils peut il m'aider au restaurant")?.titre).toBe("Un proche qui vient aider au restaurant"));
});

describe("tour 258 : côté salarié", () => {
  it.each([
    ["g pa recu ma paye", /date du virement/],
    ["combien je touche si je pars", /congés pas pris/],
    ["je comprends pas ce mot récup", /repos à la place/],
    ["je suis arrivé mais le resto est fermé", /appelez votre responsable/],
    ["le chef veut mon mot de passe", /à personne/],
    ["mes chaussures sont cassées", /gratuitement/],
  ])("« %s »", (q, texte) => expect(salarie(q).missing).toMatch(texte));
});

describe("contre-audit de la 3093 : pas de réponse à côté", () => {
  it.each([
    ["le saumon sent mauvais", /seul à seul/],
    ["la sauce sent mauvais", /seul à seul/],
    ["la chambre froide sent mauvais", /seul à seul/],
    ["le lave-vaisselle sent mauvais", /seul à seul/],
    ["ça sent mauvais dans la salle", /seul à seul/],
    ["un client sent mauvais", /seul à seul/],
    ["le livreur sent mauvais", /seul à seul/],
    ["le cuisinier dit que le saumon sent mauvais", /seul à seul/],
    ["un enfant a avalé une paille", /interdits/],
    ["la crème liquide est en rupture chez le fournisseur", /1 000 €/],
    ["le fournisseur d'azote liquide", /1 000 €/],
    ["commander du liquide vaisselle au fournisseur", /1 000 €/],
    ["le livreur a renversé un liquide", /1 000 €/],
    ["fermer définitivement la terrasse", /guichet unique/],
    ["un client est en prison", /contrat/],
    ["gobelets en plastique autorisés ?", /interdits depuis 2021/],
    ["arrêter de commander des fraises au fournisseur", /Archivez-le/],
  ])("responsable : « %s »", (q, non) => expect(gerant(q).missing ?? "").not.toMatch(non));

  it.each([
    ["mon commis sent mauvais", /seul à seul/],
    ["le fournisseur veut être payé en espèces", /1 000 €/],
    ["payer le livreur en liquide", /1 000 €/],
    ["arrêter de travailler avec un fournisseur", /Archivez-le/],
  ])("responsable, toujours juste : « %s »", (q, oui) => expect(gerant(q).missing).toMatch(oui));

  it.each([
    ["le restaurant est fermé lundi ?", /preuve/],
    ["le restaurant est fermé demain ?", /preuve/],
    ["récupération des clés", /heures en plus/],
  ])("salarié : « %s »", (q, non) => expect(salarie(q).missing ?? "").not.toMatch(non));
  it.each([
    ["il y a le feu en cuisine", "18"],
    ["il y a le feu", "18"],
    ["je suis enfermé dans la chambre froide", "18"],
    ["un enfant a avalé une paille", "15"],
  ])("la consigne d'urgence passe d'abord : « %s »", (q, numero) =>
    expect(helpEmergency(q)?.numbers).toContain(numero),
  );
  it("fermé un jour précis : pas la réponse de la porte close", () => {
    for (const q of ["le restaurant est fermé lundi ?", "le restaurant est fermé à noël"])
      expect(salarie(q).missing ?? "").not.toMatch(/forcer la porte/);
    expect(salarie("je suis arrivé mais le resto est fermé").missing).toMatch(/responsable/);
    expect(salarie("combien je touche si je pars en vacances").missing ?? "").not.toMatch(/dernier jour/);
  });
  it("le froid parle de veste chaude", () =>
    expect(salarie("j'ai froid dans la chambre froide").missing).toMatch(/veste chaude/));
});
