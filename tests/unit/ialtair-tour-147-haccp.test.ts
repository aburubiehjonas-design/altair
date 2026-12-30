import { describe, expect, it } from "vitest";
import { registreDemande } from "@/lib/ialtair/registres";
import { registrePasse } from "@/lib/ialtair/registres-passes";

/** Tour 147 : les registres sur une année, que seuls la semaine et le mois savaient lire. */
describe("registres HACCP sur une année, tour 147", () => {
  it.each([
    ["combien de nettoyages cette annee", "nettoyes"],
    ["les nettoyages de l annee derniere", "nettoyes"],
    ["combien d etiquettes cette annee", "etiquettes"],
    ["combien d ecarts cette annee", "ecarts"],
    ["les ecarts de l annee derniere", "ecarts"],
    ["combien de controles cette annee", "bilan"],
    ["notre taux de conformite cette annee", "bilan"],
    ["quel fournisseur a le plus de refus cette annee", "refusees"],
  ])("%s", (question, registre) => {
    expect(registreDemande(question)).toBe(registre);
  });

  it.each(["combien d embauches cette annee", "le nettoyage des vitres cette annee", "le bilan de l annee"])(
    "« %s » garde sa réponse",
    (question) => {
      expect(["nettoyes", "etiquettes", "ecarts", "bilan", "refusees"]).not.toContain(registreDemande(question));
    },
  );

  it.each([
    "en 2025",
    "du mois dernier",
    "de l annee",
    "du mois",
    "de la semaine",
    "l annee derniere",
    "en novembre 2025",
  ])("la date « %s » n'est pas prise dans le nom", (date) => {
    expect(registrePasse(`les nettoyages de la hotte ${date}`)).toEqual({ quoi: "nettoyages", nom: "hotte" });
  });
});
