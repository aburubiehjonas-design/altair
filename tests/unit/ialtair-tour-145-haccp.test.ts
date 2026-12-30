import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { commence } from "@/lib/ialtair/precision";
import { usageDemande } from "@/lib/ialtair/usages";

/** Tour 145 : des questions de cuisine sans réponse, et une étiquette d'un autre produit prise pour la bonne. */
describe("questions de cuisine, tour 145", () => {
  it.each([
    ["Œufs plein air", "oeufs", true],
    ["Crème fraîche 35 %", "creme", true],
    ["Tiramisu maison", "tira", true],
    ["Bœuf haché 15 %", "oeufs", false],
    ["Escalope de volaille", "ail", false],
    ["Crevettes", "riz", false],
  ])("« %s » pour « %s » : %s (C01-545)", (nom, demande, attendu) => {
    expect(commence(nom, demande)).toBe(attendu);
  });

  it.each([
    ["un aliment moisi", "un produit moisi"],
    ["les fraises ont des moisissures", "un produit moisi"],
    ["le controleur est la", "le controleur d hygiene est la"],
    ["que faire quand un controleur arrive", "le controleur d hygiene est la"],
    ["montre les controles de samedi dernier", "le bilan haccp de samedi dernier"],
    ["le nettoyage de la hotte est fait jeudi", "les nettoyages de la hotte jeudi"],
    ["je peux remettre du riz au chaud", "rechauffer du riz"],
    ["le produit de nettoyage est fini", "plus de produit de nettoyage"],
  ])("%s, en clair", (question, attendu) => {
    expect(enClair(question, true)).toBe(attendu);
    expect(enClair(attendu, true) ?? attendu).toBe(attendu);
  });

  it.each(["le mur est moisi", "le controleur de gestion est la", "les controles de prix"])(
    "« %s » n'est pas réécrit",
    (question) => {
      expect(enClair(question, true)).toBeNull();
    },
  );

  it.each([
    ["quand changer l eau du bain marie", "L'eau du bain-marie"],
    ["le client veut emporter le tartare", "Un plat cru à emporter"],
    ["humidite de la reserve seche", "La réserve sèche"],
    ["plus de desinfectant", "Plus de produit de nettoyage"],
    ["le cuisinier tousse", "Un salarié malade en cuisine"],
  ])("%s", (question, titre) => {
    expect(usageDemande(question)?.titre).toBe(titre);
  });

  it("les ventes de tartare à emporter restent des ventes", () => {
    expect(usageDemande("combien de tartares vendus a emporter")?.titre ?? "").not.toBe("Un plat cru à emporter");
  });
});
