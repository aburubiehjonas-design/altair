import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 160", () => {
  it.each([
    [
      "combien de fois le congelateur est monte au dessus de moins 15 en decembre",
      "combien de fois le congelateur a depasse moins 15 degres en decembre",
    ],
    ["combien de fois le congelateur a depasse moins 15", "combien de fois le congelateur a depasse moins 15 degres"],
    ["combien de fois le frigo a depasse 5 ce mois ci", "combien de fois le frigo a depasse 5 degres ce mois ci"],
    ["nettoyage en retard", "quels nettoyages sont en retard"],
    ["quel appareil n a pas ete releve depuis longtemps", "les temperatures des frigos"],
    ["a partir de combien je refuse du poisson", "temperature maximum du poisson a la livraison"],
    ["a quelle heure est le prochain releve", "a quelle heure sont les releves"],
    ["j ai mis la mauvaise temperature comment corriger", "comment corriger un releve"],
    ["annuler un releve", "comment corriger un releve"],
    ["combien de jours pour une creme patissiere", "duree de conservation d une creme patissiere"],
    ["un fournisseur m appelle pour rappeler un lot", "un produit rappele"],
    ["a qui declarer une tiac", "un client a ete malade"],
    ["notre derniere inspection s est passee comment", "quel est notre niveau alim confiance"],
    ["changer la frequence de la hotte", "comment changer le plan de nettoyage"],
    ["le nettoyage du mois est fait", "les nettoyages de ce mois"],
    ["l inspecteur demande les six derniers mois", "ou est le dossier haccp"],
    ["note globale hygiene", "on est pret pour un controle"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    "le frigo est passe au dessus de 8",
    "le congelateur est monte a plus de moins 5",
    "le congelateur est monte a plus de moins 5 cette nuit",
    "le congelateur est monte a plus de moins 5 hier",
    "la chambre froide est montee au dessus de 10 degres",
    "le congelateur est passe au dessus de zero",
    "combien de jours pour la creme solaire",
  ])("« %s » garde sa réponse : la consigne d'abord", (question) => {
    expect(enClair(question, true)).toBeNull();
  });

  it("les suites gardent le jour et le geste", () => {
    expect(suiteDuRegistre("et combien de manques", "combien de releves faits hier")).toBe(
      "combien de controles oublies hier",
    );
    expect(suiteDuRegistre("et un salarie", "comment supprimer un fournisseur", false)).toBe(
      "comment supprimer un salarie",
    );
  });
});
