import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { knownRule } from "@/lib/help/regle-connue";

const gerant = guidesFor({ can: () => true, open: () => true });
const premiers = (q: string) => {
  const hits = searchHelp(q, gerant);
  expect(hits.missing).toBeNull();
  return hits.guides.slice(0, 3).map((g) => g.slug);
};

describe("aide : questions longues et dictées (tours 176 à 178)", () => {
  it.each([
    ["je voudrais comparer ce mois avec le mois dernier", "demander-un-chiffre"],
    ["hier on a fait un gros service et je voudrais savoir combien on a fait", "demander-un-chiffre"],
    ["à quelle heure mon salarié est arrivé ce matin", "voir-la-feuille-de-presence"],
    ["j'ai un contrôle demain matin et je veux avoir tous mes papiers prêts", "preparer-un-controle"],
    ["ma cuisinière me demande si elle peut avoir son lundi parce qu'elle a un rendez-vous", "repondre-a-une-absence"],
    ["j'aimerais bien savoir combien je gagne sur mon burger une fois tout payé", "voir-ce-que-rapporte-un-plat"],
    ["recette pour 40 personnes", "suivre-une-fiche-de-fabrication"],
    ["stock trop élevé", "reperer-le-stock-qui-dort"],
    ["la facture est en anglais", "deposer-une-facture"],
  ])("« %s » → %s", (q, slug) => expect(premiers(q)).toContain(slug));

  it("la langue d'ALTAIR et les livres de cuisine gardent leur réponse", () => {
    expect(searchHelp("mettre altair en anglais", gerant).missing).toContain("écrit en français");
    expect(searchHelp("une recette de mousse au chocolat", gerant).missing).toContain("pas de recettes");
  });
  it("« j'ai oublié de noter la livraison d'hier » n'est pas une livraison incomplète", () => {
    expect(knownRule("j'ai oublié de noter la livraison d'hier")).toBeNull();
    expect(knownRule("il manque des produits dans la livraison")?.titre).toBe(
      "Il manque des produits dans une livraison",
    );
  });
});

describe("aide : une personne perdue (tour 178)", () => {
  const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);
  it.each(["bonjour", "aide moi", "je ne comprends rien", "je sais pas quoi faire", "bonjour j'ai besoin d'aide"])(
    "« %s » : par où commencer",
    (q) => {
      expect(searchHelp(q, gerant).missing).toContain("avec vos mots");
      expect(searchHelp(q, gerant).guides[0]?.slug).toBe("bien-demarrer");
      expect(salarie(q).guides[0]?.slug).toBe("voir-mon-planning");
    },
  );
  it.each(["aide moi à ajouter un salarié", "je comprends pas la tva", "bonjour le frigo est en panne"])(
    "« %s » a un sujet : ses guides",
    (q) => expect(premiers(q)).not.toContain("bien-demarrer"),
  );
  it.each([
    ["je me suis trompé", "pas de bouton pour défaire"],
    ["j'ai effacé par erreur", "pas de bouton pour défaire"],
    ["est-ce que mes données sont en sécurité", "séparées"],
    ["lire à voix haute", "VoiceOver"],
    ["les lettres sont trop petites", "agrandissez"],
  ])("« %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));
  it("« je me suis trompé de fournisseur » garde ses guides", () =>
    expect(searchHelp("je me suis trompé de fournisseur", gerant).missing).toBeNull());
  it("un mot montré du doigt est expliqué", () => {
    expect(searchHelp("j'ai pas compris le mot marge", gerant).terms.map((t) => t.slug)).toContain("marge-brute");
    expect(searchHelp("je ne trouve plus le mot de passe", gerant).terms).toEqual([]);
  });
  it("un salarié qui veut parler à quelqu'un", () =>
    expect(salarie("je veux parler à quelqu'un").missing).toContain("votre responsable"));
});
