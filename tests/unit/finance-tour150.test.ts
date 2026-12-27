/** Audit 360°, chantier 19, tour 150 : questions d'argent mal lues par IA.LTAIR (C19-394 à C19-397). */
import { describe, expect, it } from "vitest";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { normaliser } from "@/lib/ialtair/texte";
import { usageDemande } from "@/lib/ialtair/usages";

describe("Questions d'argent relues", () => {
  it.each([
    ["CA moyen par service", "ventes du midi et du soir"],
    ["Combien de tickets annulés ?", "annulations en caisse"],
    ["Top 5 des charges", "les 5 plus grosses charges"],
    ["Top 3 des dépenses en novembre", "les 3 plus grosses charges en novembre"],
  ])("« %s »", (question, relue) => {
    expect(relireRaccourci(normaliser(question))).toBe(relue);
  });
  it("les plats gardent leur classement", () => {
    expect(relireRaccourci(normaliser("Top 3 des plats"))).not.toContain("charges");
  });
  it.each([
    ["Combien de CFE je dois payer ?", "Cotisation foncière des entreprises (CFE)"],
    ["C'est quoi la CFE ?", "Cotisation foncière des entreprises (CFE)"],
    ["Combien de taxe foncière je dois ?", "Taxe foncière"],
    ["Taxe d'apprentissage", "Taxe d'apprentissage"],
    ["Taxe sur les salaires", "Taxe sur les salaires"],
  ])("un impôt nommé reçoit sa réponse : « %s »", (question, titre) => {
    expect(usageDemande(normaliser(question))?.titre).toBe(titre);
  });
  it("la date de la CFE et la TVA gardent leur réponse", () => {
    expect(usageDemande(normaliser("Quand payer la CFE ?"))).toBeNull();
    expect(usageDemande(normaliser("Combien de TVA je dois ?"))).toBeNull();
  });
});
