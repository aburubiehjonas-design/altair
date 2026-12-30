import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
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
