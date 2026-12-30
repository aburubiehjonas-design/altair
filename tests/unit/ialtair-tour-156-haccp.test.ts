import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

describe("IA.LTAIR et le HACCP, tour 156", () => {
  it.each([
    ["combien de livraisons controlees en decembre", "les receptions haccp en decembre"],
    ["j ai refuse un carton de poulet je note ou", "comment noter une livraison refusee"],
    ["qui a fait l etiquette de la sauce tomate", "qui a fait le nettoyage"],
    ["la sauce tomate a ete faite quand", "les etiquettes de sauce tomate"],
    ["quand on doit refaire une analyse", "quand est la prochaine analyse"],
    ["la prochaine analyse c est quand", "quand est la prochaine analyse"],
    ["combien d analyses non conformes cette annee", "les resultats d analyses cette annee"],
    ["dernier resultat du labo conforme", "les analyses du laboratoire"],
    ["il manque quoi dans mon pms", "le pms est complet"],
    ["qui doit nettoyer les frigos", "quand on a nettoye la frigos"],
    ["quels produits periment dans deux jours", "quels produits periment apres demain"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it("la hotte garde sa société de nettoyage", () => {
    expect(enClair("qui nettoie la hotte", true)).toBeNull();
  });

  it("les suites restent sur le registre lu", () => {
    expect(suiteDuRegistre("il etait bon", "le dernier resultat du labo")).toBe("le dernier resultat du labo");
    expect(suiteDuRegistre("et apres demain", "quelles preparations periment demain")).toBe(
      "quels produits periment apres demain",
    );
  });
});
