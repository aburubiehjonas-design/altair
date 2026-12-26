/** IA.LTAIR : ce qui est lu, avant tout calcul. Phrases qui ont été mal lues au moins une fois. */
import { describe, expect, it } from "vitest";
import { calculDemande } from "@/lib/ialtair/calculs";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { normaliser } from "@/lib/ialtair/texte";

const lire = (q: string) => lireQuestion(relireRaccourci(normaliser(q)));
const calcul = (q: string) => calculDemande(relireRaccourci(normaliser(q)), "2026-12-24");

describe("Un mot juste n'est pas corrigé", () => {
  it.each(["est-ce que j'ai intérêt à fermer", "prix de la mangue", "comment brancher ma caisse", "import des ventes"])(
    "%s",
    (q) => {
      const l = lire(q);
      expect(l.texte).not.toMatch(/internet|manque|impot/);
    },
  );
});

describe("Les nouveaux calculs", () => {
  it.each([
    ["combien je perds si je ferme une semaine en août", "fermer"],
    ["et si je fermais trois jours", "fermer"],
    ["quel jour férié marche le mieux", "feries"],
    ["il me manque combien pour battre l'an dernier", "battre"],
    ["combien de couverts hier soir", "ticket_service"],
  ])("%s", (q, genre) => {
    expect(calcul(q)?.genre).toBe(genre);
  });
  it.each(["si je ferme le lundi", "on ferme à quelle heure", "est-ce que le fournisseur ferme en août"])(
    "%s : pas une fermeture à chiffrer",
    (q) => {
      expect(calcul(q)?.genre).not.toBe("fermer");
    },
  );
  it("laisse l'équipe et les réservations de côté", () => {
    expect(calcul("combien de personnes travaillent samedi midi")).toBeNull();
    expect(calcul("combien de couverts réservés demain soir")).toBeNull();
  });
});

describe("Des questions simples qui partaient à côté (tour 20)", () => {
  it.each([
    ["est-ce que je suis en règle", "documents"],
    ["la semaine est meilleure que la semaine dernière ?", "ca"],
    ["est-ce que mon activité baisse", "ca"],
    ["combien il me reste à faire ce mois-ci", "objectif"],
    ["combien je devrais faire aujourd'hui", "prevision_ca"],
    ["que dois-je regarder ce matin", "anomalies"],
    ["quand la caisse a été lue pour la dernière fois", "connexions"],
    ["quel jour de la semaine je perds de l'argent", "resultat"],
    ["est-ce que j'ai assez d'argent pour payer les salaires", "tresorerie"],
    ["quels plats ne marchent pas", "meilleures_ventes"],
    ["le frigo ne marche pas", "pannes"],
    ["quel CDD se termine", "equipe_jour"],
    ["quelle est ma plus grosse table ce soir", "reservations"],
    ["qui fait trop d'heures", "equipe_jour"],
  ])("%s", (q, sujet) => {
    expect(lire(q).intentions[0]).toBe(sujet);
  });
  it("« ça change quoi » n'est pas le CA", () => {
    expect(calcul("si le poulet augmente de 10 % ça change quoi")?.genre).toBe(
      calcul("si le poulet augmente de 10 %")?.genre,
    );
    expect(calcul("si le poulet augmente de 10 %")).not.toBeNull();
  });
});
