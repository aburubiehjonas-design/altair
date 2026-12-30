import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);

/** Audit 360°, chantier 17, tour 257 : questions jamais posées, dont la première réponse partait à côté. */
describe("tour 257 : côté responsable", () => {
  it.each([
    ["mon chef de cuisine est tombé amoureux d'une serveuse", /vie privée/],
    ["deux salariés sont en couple", /vie privée/],
    ["le mot de passe de la tablette", /n'a pas de mot de passe/],
    ["comment calculer mon seuil de rentabilité", /Prévisions/],
    ["payer une facture en plusieurs fois", /accord par écrit/],
    ["payer la facture metro en trois fois", /accord par écrit/],
    ["est ce que je peux me payer", /Gardez de côté la TVA/],
    ["remettre les espèces à la banque", /ne compte pas la caisse/],
  ])("« %s »", (q, texte) => expect(gerant(q).missing).toMatch(texte));

  it("le mot du lexique seul garde sa définition", () => expect(gerant("seuil de rentabilité").missing).toBeNull());

  it("une démission reçue par SMS n'est pas une question sur les SMS", () => {
    const r = gerant("mon serveur a démissionné par sms");
    expect(r.missing ?? "").not.toMatch(/SMS/);
    expect(r.guides[0]?.slug).toBe("enregistrer-un-depart");
  });

  it.each([
    ["faire réparer le frigo", "signaler-une-panne"],
    ["mettre deux personnes le vendredi soir", "faire-le-planning"],
    ["je me suis trompé de restaurant", "changer-de-restaurant-affiche"],
    ["le commis est tombé dans l'escalier", "declarer-un-accident-du-travail"],
    ["la serveuse est tombée", "declarer-un-accident-du-travail"],
  ])("« %s » → %s", (q, slug) => expect(gerant(q).guides[0]?.slug).toBe(slug));
});

describe("tour 257 : côté salarié", () => {
  it.each([
    ["on m'a fait travailler 12 heures", /11 h 30 en salle/],
    ["j'ai fait 13h aujourd'hui", /11 h en cuisine/],
    ["est ce que je suis payé le jour férié", /payé double/],
    ["le jour férié n'est pas payé", /payé double/],
    ["mon repas est il gratuit", /fiche de paie/],
    ["le client est agressif", /le 17/],
    ["est-ce que le 14 juillet est payé double", /payé double/],
  ])("« %s »", (q, texte) => expect(salarie(q).missing).toMatch(texte));

  it.each([
    "j'ai fait une journée de 13 heures",
    "j'ai travaillé plus de 12h",
    "13h au lieu de 8h travaillées aujourd'hui",
  ])("« c'est trop » : « %s »", (q) => expect(salarie(q).missing ?? "").toMatch(/c'est trop/));
  it.each([
    "je travaille de 10h à 14h et de 18h à 23h",
    "je travaille à 14h",
    "j'ai fait 15 heures cette semaine",
    "ma journée 9h 15h",
    "je commence à 12 heures demain",
    "12 heures de repos",
  ])("pas « c'est trop » : « %s »", (q) => expect(salarie(q).missing ?? "").not.toMatch(/c'est trop/));
  it("« je suis en vacances quand » ouvre le planning", () =>
    expect(salarie("je suis en vacances quand").guides[0]?.slug).toBe("voir-mon-planning"));
});

describe("tour 257 : le coup de chaleur en cuisine", () => {
  it.each([
    "coup de chaleur",
    "le plongeur a eu un coup de chaud",
    "insolation",
    "il a très chaud et délire",
    "il a trop chaud et vomit",
    "il ne transpire plus et a très chaud",
  ])("le 15 : « %s »", (q) => {
    expect(helpEmergency(q)?.title).toBe("Un coup de chaleur");
    expect(helpEmergency(q)?.numbers).toContain("15");
  });
  it.each([
    "il fait trop chaud en cuisine",
    "le frigo a eu un coup de chaleur",
    "le four a pris un coup de chaud",
    "le plat est trop chaud",
  ])("pas une urgence : « %s »", (q) => expect(helpEmergency(q)).toBeNull());
});

describe("contre-audit de la 3078 : un liquide brûlant renversé sur quelqu'un", () => {
  it.each([
    "un enfant s'est renversé la soupe dessus",
    "un enfant s'est renversé le café dessus",
    "un enfant s'est renversé l'huile dessus",
    "un bébé a renversé le thé sur lui",
    "je me suis renversé de l'huile dessus",
    "le serveur s'est renversé la soupe dessus",
  ])("une brûlure : « %s »", (q) => expect(helpEmergency(q)?.title).toBe("Une brûlure"));
  it.each([
    "la soupe s'est renversée par terre",
    "un client a renversé son café sur la nappe",
    "j'ai renversé la sauce",
  ])("pas une urgence : « %s »", (q) => expect(helpEmergency(q)).toBeNull());
});
