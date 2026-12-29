import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);

/** Audit 360°, chantier 17, tours 232 à 234 : 117 questions jamais posées, celles qui rataient. */
describe("tour 232 : questions du gérant", () => {
  it.each([
    ["combien de temps je dois garder les papiers haccp", /5 ans/],
    ["combien je dois garder les étiquettes de viande", /6 mois/],
    ["je veux arrêter un cdd avant la fin", /accord écrit/],
    ["changer le code wifi", /box/],
    ["je veux changer le logo sur mes documents", /carte d'avis/],
    ["mettre le menu en anglais", /ne traduit pas/],
    ["le site rame", /4G/],
  ])("« %s » a une réponse", (q, text) => {
    expect(gerant(q).missing).toMatch(text);
  });

  it.each([
    ["je me suis trompé de prix sur une facture déjà validée", "annuler-une-facture-dachat"],
    ["je change de fournisseur de légumes", "ajouter-un-fournisseur"],
    ["comment ajouter ma note d'essence", "saisir-une-facture-a-la-main"],
    ["je veux savoir combien m'a coûté la viande ce mois ci", "voir-ses-depenses-par-fournisseur"],
    ["la publicité facebook ne marche plus", "surveiller-son-budget-publicite"],
  ])("« %s » mène à %s", (q, slug) => {
    expect(gerant(q).guides[0]?.slug).toBe(slug);
  });

  it("les questions voisines gardent leur réponse", () => {
    expect(gerant("wifi pour les clients").missing).toMatch(/invité/);
    expect(gerant("imprimer les étiquettes de date").missing).toBeNull();
    expect(gerant("mettre mon logo sur la carte d'avis").guides[0]?.slug).toBe("mettre-son-logo-sur-la-carte-davis");
  });
});

describe("tour 232 : questions du salarié", () => {
  it.each([
    ["j'ai oublié de pointer ce matin", /touchez « Arrivée » maintenant/i],
    ["j'ai oublié de badger en arrivant", /touchez « Arrivée » maintenant/i],
    ["j'ai oublié de pointer en partant ce matin", /Dire mon heure de départ/],
    ["j'ai oublié de pointer", /Départ oublié/],
    ["c'est quoi la différence entre pointé et validé", /part en paie/],
    ["je quitte mon travail la semaine prochaine", /démission/],
  ])("« %s » a la bonne réponse", (q, text) => {
    expect(salarie(q).missing).toMatch(text);
  });

  it("« je comprends rien à mon contrat » mène au contrat", () => {
    expect(salarie("je comprends rien à mon contrat").guides[0]?.slug).toBe("voir-mon-contrat");
  });
});

describe("tour 234 : le grave passe avant le pratique", () => {
  it("« parler à quelqu'un du harcèlement » ne renvoie pas au responsable", () => {
    const { missing } = salarie("je veux parler à quelqu'un du harcèlement");
    expect(missing).toMatch(/médecine du travail/);
    expect(missing).not.toMatch(/c'est lui qui peut les changer/);
    expect(salarie("je veux parler à quelqu'un de mes horaires").missing).toMatch(/votre responsable/);
  });

  it("un produit décongelé ne se recongèle pas", () => {
    expect(gerant("je peux recongeler").missing).toMatch(/jamais/);
    expect(gerant("recongeler un produit une fois cuit").missing ?? "").not.toMatch(/^Non/);
  });

  it("voir les heures d'un autre : ce n'est pas le bon compte", () => {
    expect(salarie("je vois les heures d'un autre").missing).toMatch(/déconnectez-vous/);
  });

  it.each([
    ["mon boulanger commence à 3 h", "faire-le-planning"],
    ["le contrôle technique de la hotte", "tenir-le-registre-de-securite"],
    ["il manque des infos sur la fiche de mon nouveau salarié", "changer-les-infos-dun-salarie"],
  ])("« %s » mène à %s", (q, slug) => {
    expect(gerant(q).guides[0]?.slug).toBe(slug);
  });
});

describe("tour 236 : restes du contre-audit", () => {
  it.each([
    "un salarié refuse de travailler le dimanche, il a le droit ?",
    "je peux obliger un serveur à travailler le dimanche",
  ])("gérant : « %s » parle du contrat", (q) => {
    expect(gerant(q).missing).toMatch(/contrat/);
  });
  it("fermer le dimanche reste un réglage", () => {
    expect(gerant("fermer le dimanche").guides[0]?.slug).toBe("indiquer-les-jours-fermes");
  });
  it("la détresse donne un numéro, des deux côtés", () => {
    for (const q of ["je suis triste, parler à quelqu'un", "je suis triste"]) {
      expect(gerant(q).missing).toMatch(/3114/);
      expect(salarie(q).missing).toMatch(/3114/);
    }
    expect(salarie("je refuse de travailler le dimanche").missing).toMatch(/votre accord/i);
  });
  it("« ramonage de la hotte » mène au registre", () => {
    expect(gerant("ramonage de la hotte").guides[0]?.slug).toBe("tenir-le-registre-de-securite");
  });
});
