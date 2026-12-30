import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registreDemande } from "@/lib/ialtair/registres";
import { registrePasse } from "@/lib/ialtair/registres-passes";

/** Tour 151 (C01-557 à C01-559) : registres d'un mois ou d'une année, et deux réponses rendues à leur sujet. */
describe("registres HACCP datés, tour 151", () => {
  it.each([
    ["la tracabilite de novembre", "traces"],
    ["la tracabilite en 2025", "traces"],
    ["combien de produits traces cette semaine", "traces"],
    ["les nettoyages en novembre 2026", "nettoyes"],
    ["les etiquettes en 2025", "etiquettes"],
    ["les nettoyages prevus mardi", "a_nettoyer"],
  ])("« %s » : %s", (question, registre) => {
    expect(registreDemande(question)).toBe(registre);
  });

  it.each(["la tracabilite du saumon", "la tracabilite"])("« %s » garde sa réponse", (question) => {
    expect(registreDemande(question)).not.toBe("traces");
  });

  it("« de noël » est une date, pas un produit", () => {
    expect(registrePasse("les etiquettes de saumon de noel")).toEqual({ quoi: "etiquettes", nom: "saumon" });
    expect(registrePasse("les etiquettes de noel")).toBeNull();
    expect(registreDemande("les etiquettes de noel")).toBe("etiquettes");
  });

  it.each([
    ["metro nous a livre quoi hier", "les receptions de metro hier"],
    ["metro m a livre quoi hier", "les receptions de metro hier"],
    ["maree fictive nous a livre quoi hier", "les receptions de maree fictive hier"],
    ["combien de jours il reste pour le poulet", "c est quand la dlc de la poulet"],
    ["combien de jours il reste avant de jeter la sauce tomate", "c est quand la dlc de la sauce tomate"],
    ["qu est ce qu on nettoie le mardi", "les nettoyages prevus mardi"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    "combien de jours il reste pour la declaration de tva",
    "combien de temps il reste pour le contrat",
    "combien de jours il reste pour la cloture",
    "combien de jours il reste a paul",
    "le nettoyage du planning a ete fait",
  ])("« %s » n'est pas une question de cuisine", (question) => {
    expect(enClair(question, true)).toBeNull();
  });
});
