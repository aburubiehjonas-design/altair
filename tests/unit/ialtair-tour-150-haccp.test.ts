import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registreDemande } from "@/lib/ialtair/registres";
import { registrePasse } from "@/lib/ialtair/registres-passes";

/** Tour 150 (C01-554) : « les étiquettes du 24 décembre » cherchait un produit nommé « 24 » et répondait « aucune ». */
describe("dates en plusieurs mots dans les registres HACCP, tour 150", () => {
  const dates = [
    "du 24 decembre",
    "du 24 decembre 2026",
    "du 24/12",
    "du 24/12/2026",
    "du jeudi 24 decembre",
    "du 1er au 10 decembre",
    "du 01/12 au 10/12",
    "entre le 1er et le 10 decembre",
    "entre le 1er novembre et le 10 decembre",
    "de janvier a mars",
    "du 3e trimestre",
    "du premier trimestre 2026",
    "du trimestre dernier",
  ];
  it.each(dates)("« les nettoyages %s » : le registre, sans nom inventé", (date) => {
    expect(registrePasse(`les nettoyages ${date}`)).toBeNull();
    expect(registreDemande(`les nettoyages ${date}`)).toBe("nettoyes");
    expect(registrePasse(`les nettoyages de la hotte ${date}`)).toEqual({ quoi: "nettoyages", nom: "hotte" });
    expect(registrePasse(`les etiquettes de saumon ${date}`)).toEqual({ quoi: "etiquettes", nom: "saumon" });
  });

  it.each(dates)("« les écarts %s »", (date) => {
    expect(registreDemande(`les ecarts ${date}`)).toBe("ecarts");
  });

  it.each(["nettoyage non enregistre le 22/12/2026", "nettoyage quotidien 8/10", "les factures du 24 decembre"])(
    "« %s » garde sa réponse",
    (texte) => {
      expect(registreDemande(texte)).toBeNull();
    },
  );

  it.each([
    ["l etiquette du saumon", "c est quand la dlc de la saumon"],
    ["la derniere etiquette de creme", "c est quand la dlc de la creme"],
    ["rapport haccp du mois de novembre", "bilan haccp de novembre"],
    ["rapport haccp de la semaine derniere", "bilan haccp de la semaine derniere"],
    ["quelle a ete la pire temperature de l annee", "combien de releves hors limites cette annee"],
    ["combien de temperatures a coeur cette annee", "les controles de plats cette annee"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });
});
