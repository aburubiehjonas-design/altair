import { describe, expect, it } from "vitest";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { urgenceDemandee } from "@/lib/ialtair/urgences";
import { normaliser } from "@/lib/ialtair/texte";
import { searchPages } from "@/lib/search/pages";
import { administratifEntries } from "@/lib/shell/categories";

const titre = (q: string) => regleSecurite(normaliser(q))?.titre ?? null;

describe("règles de sécurité demandées à IA.LTAIR (C06-238 à C06-240)", () => {
  it.each([
    ["Faut-il un défibrillateur dans un restaurant ?", "Un défibrillateur au restaurant"],
    ["Faut-il une alarme incendie ?", "L'alarme incendie"],
    ["Que contient une trousse de secours ?", "La trousse de secours"],
    ["Combien de secouristes il faut ?", "Les secouristes"],
    ["Combien de personnes max dans mon restaurant ?", "Combien de personnes dans le restaurant"],
    ["C'est quoi un ERP de 5e catégorie ?", "Combien de personnes dans le restaurant"],
    ["La commission de sécurité passe quand dans un petit restaurant ?", "La commission de sécurité"],
    ["Quelles affiches de sécurité obligatoires ?", "Les affichages de sécurité"],
    ["Qui paie les chaussures de sécurité ?", "Chaussures de sécurité et protections"],
    ["Un salarié harcelé que faire ?", "Un harcèlement signalé"],
    ["Produits dangereux où les ranger ?", "Ranger les produits dangereux"],
    ["Un salarié a eu un accident en venant au travail", "Un accident de trajet"],
    ["Qui déclare l'accident d'un intérimaire ?", "Un intérimaire blessé"],
    ["Le salarié est en arrêt après son accident, qui le paie ?", "L'arrêt après un accident du travail"],
    ["J'ai oublié de déclarer un accident", "Un accident pas encore déclaré"],
    ["Faut-il noter une petite coupure ?", "Une petite blessure"],
    ["Que risque-t-on sans DUERP ?", "Sans document unique"],
    ["Dois-je envoyer le DUERP à la médecine du travail ?", "Envoyer le document unique"],
    ["Qui doit faire le DUERP ?", "Faire le document unique"],
  ])("%s", (question, attendu) => {
    expect(titre(question)).toBe(attendu);
  });

  it("« tous les combien » donne le rythme du registre et sa source, jamais « rien n'est noté »", () => {
    const x = regleSecurite(normaliser("Tous les combien vérifier les extincteurs ?"))!;
    expect(x.titre).toBe("Vérification des extincteurs");
    expect(x.texte).toContain("Tous les 12 mois");
    expect(x.texte).toContain("Source :");
    expect(regleSecurite(normaliser("Tous les combien faire un exercice d'évacuation ?"))!.texte).toContain("6 mois");
    expect(titre("Tous les combien ramoner la hotte ?")).toBe("Nettoyage de la hotte et des conduits");
  });

  it.each([
    "Combien de couverts hier ?",
    "Combien de clients hier ?",
    "Combien d'accidents cette année ?",
    "Quand est le prochain contrôle des extincteurs ?",
    "On a un secouriste ?",
    "Où est la trousse de secours ?",
    "Tous les combien nettoyer la hotte ?",
    "Tous les combien changer l'huile ?",
    "Le DUERP est à jour ?",
    "Un client me harcèle au téléphone",
    "Un salarié refuse de porter ses chaussures de sécurité",
    "Combien coûte un défibrillateur ?",
    "Mes coupures de planning à temps partiel",
    "Prix de la javel",
  ])("ne prend pas la place d'une autre réponse : %s", (question) => {
    expect(titre(question)).toBeNull();
  });

  it("un produit avalé est une urgence, même sans son nom", () => {
    expect(urgenceDemandee(normaliser("Quelqu'un a avalé du produit"))?.titre).toBe(
      "Un produit chimique avalé, respiré ou reçu",
    );
  });
});

it.each([
  ["ramonage", "/administratif/securite"],
  ["défibrillateur", "/administratif/securite"],
  ["trousse de secours", "/administratif/securite"],
  ["garantie", "/administratif/pannes"],
])("la recherche propose la page qui suit « %s » (C06-237)", (mot, page) => {
  const cats = [{ code: "administratif", label: "Administratif", icon: "x", entries: administratifEntries(true) }];
  const lu = searchPages(cats as unknown as Parameters<typeof searchPages>[0], mot, () => true);
  expect(lu?.items.map((i) => i.href)).toContain(page);
});

describe("urgences et consignes de l'équipe (C06-279, C06-280)", () => {
  it.each([
    ["Qui appeler en cas de feu ?", "Qui appeler en urgence"],
    ["Quel numéro en cas d'incendie ?", "Qui appeler en urgence"],
    ["Qui appeler en cas de malaise ?", "Qui appeler en urgence"],
    ["Qui appeler si quelqu'un se coupe ?", "Qui appeler en urgence"],
    ["Faut-il appeler le 15 ou le 18 ?", "Qui appeler en urgence"],
    ["Comment utiliser un extincteur ?", "Se servir d'un extincteur"],
    ["Où est le point de rassemblement ?", "Le point de rassemblement"],
    ["Qui dirige l'évacuation ?", "Qui fait quoi pendant une évacuation"],
    ["Comment évacuer une personne en fauteuil roulant ?", "Qui fait quoi pendant une évacuation"],
    ["Où noter des travaux ?", "Ce que contient le registre de sécurité"],
    ["Que doit contenir le registre de sécurité ?", "Ce que contient le registre de sécurité"],
    ["Que faire en cas de coupure ?", "En cas de coupure"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it("laisse les comptes, les coupures de courant et le registre à leur réponse", () => {
    for (const q of [
      "Combien d'accidents ce mois-ci ?",
      "Que faire en cas de coupure de courant ?",
      "Comment noter la vérification d'un extincteur ?",
      "Quel numéro de table a eu un accident ?",
      "Qui appeler en cas de fuite de gaz ?",
      "Qui prévenir en cas d'accident du travail ?",
      "Coup de feu : qui appeler en renfort ?",
    ])
      expect(titre(q) ?? "", q).not.toMatch(/^(?:Qui appeler en urgence|Se servir|En cas de coupure)/);
  });
});
