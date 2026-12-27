/** Audit 360°, chantier 19, tour 141 : questions d'argent mal lues par IA.LTAIR (C19-381 à C19-384). */
import { describe, expect, it } from "vitest";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { normaliser } from "@/lib/ialtair/texte";

describe("Questions d'argent relues", () => {
  it.each([
    ["Combien me coûte un salarié absent ?", "cout d une absence"],
    ["Combien ça me coûte quand quelqu'un est absent ?", "cout d une absence"],
    ["Qu'est-ce qui a le plus augmenté dans mes charges ?", "quelle charge a le plus augmente"],
    ["Combien d'électricité par couvert ?", "energie par couvert"],
    ["Combien de gaz par couvert en novembre ?", "energie par couvert en novembre"],
    ["Combien il me reste sur une commande Uber Eats ?", "combien uber eats me prend par commande"],
    ["Combien je gagne vraiment sur les livraisons ?", "combien uber eats me prend par commande"],
  ])("« %s »", (question, relue) => {
    expect(relireRaccourci(normaliser(question))).toBe(relue);
  });
  it("les questions voisines gardent leur réponse", () => {
    expect(relireRaccourci(normaliser("Combien d'électricité par mois ?"))).toBe("combien coute l electricite");
    expect(relireRaccourci(normaliser("Combien me coûte un salarié ?"))).not.toContain("absence");
    expect(relireRaccourci(normaliser("Qu'est-ce qui augmente chez mes fournisseurs ?"))).not.toContain("charge");
  });
});
