/** Audit 360°, chantier 19, tour 147 : questions d'argent mal lues par IA.LTAIR (C19-391 à C19-393). */
import { describe, expect, it } from "vitest";
import { paiementDemande } from "@/lib/ialtair/precision";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { normaliser } from "@/lib/ialtair/texte";

describe("Questions d'argent relues", () => {
  it.each([
    ["Combien de tickets resto j'ai encaissés ?", "encaissements en titres restaurant"],
    ["Combien il reste à payer sur mon prêt ?", "combien il me reste a rembourser sur mon pret"],
    ["Reste à payer de mon crédit", "combien il me reste a rembourser sur mon pret"],
  ])("« %s »", (question, relue) => {
    expect(relireRaccourci(normaliser(question))).toBe(relue);
  });
  it("les questions voisines gardent leur réponse", () => {
    expect(relireRaccourci(normaliser("Combien il reste à payer à mes fournisseurs ?"))).not.toContain("pret");
    expect(relireRaccourci(normaliser("Combien de tickets ce midi ?"))).not.toContain("restaurant");
  });
  it.each([
    ["Combien en chèques vacances ?", "chèque-vacances"],
    ["Combien en carte cadeau ?", "carte cadeau"],
    ["Paiements en ligne du mois", "paiement en ligne"],
    ["Combien en carte ?", "carte bancaire"],
    ["Combien en chèque ?", "chèque"],
    ["Combien en chèques déjeuner ?", "titre restaurant"],
  ])("moyen nommé : « %s »", (question, dit) => {
    expect(paiementDemande(normaliser(question))?.dit).toBe(dit);
  });
});
