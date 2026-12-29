import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { suiteDuRegistre } from "@/lib/ialtair/registres-suite";

/** Tour 143 : réceptions d'une famille, nuit d'un frigo, et questions courtes posées après une réponse. */
describe("registres HACCP, tour 143", () => {
  it.each([
    ["la temperature du frigo cuisine cette nuit", "les temperatures du frigo cuisine depuis hier"],
    ["le congelateur le plus chaud", "quel congelateur est le plus chaud"],
    ["les etiquettes de demain", "quel produit expire demain"],
    ["combien de kilos de viande recus ce mois", "les receptions de viande ce mois"],
    ["combien de kilos de saumon on a recu", "les receptions de saumon"],
    ["les receptions de la semaine", "combien de receptions controlees cette semaine"],
    ["les receptions de ce matin", "combien de receptions controlees ce matin"],
    ["les receptions du fournisseur halles", "les receptions de halles"],
  ])("%s", (question, attendu) => {
    expect(enClair(question, question)).toBe(attendu);
    expect(enClair(attendu, attendu) ?? attendu).toBe(attendu);
  });

  it.each([
    ["et cette nuit", "la temperature du frigo cuisine", "les temperatures du frigo cuisine depuis hier"],
    ["on en a encore", "les produits rappeles", "les produits rappeles"],
    ["laquelle", "les analyses du labo", "les analyses du labo"],
    ["comment les faire signer", "qui n a pas signe les regles d hygiene", "comment faire signer les regles d hygiene"],
  ])("« %s » après « %s »", (question, avant, attendu) => {
    expect(suiteDuRegistre(question, avant)).toBe(attendu);
  });
});
