import { describe, expect, it } from "vitest";
import { usageDemande } from "@/lib/ialtair/usages";
import { normaliser } from "@/lib/ialtair/texte";
import { equipementsDuType } from "@/lib/services/steering/ialtair-reparations";

describe("IA.LTAIR : compter les appareils par type, et deux règles de cuisine (tour 136)", () => {
  it("un frigo compte même si son nom ne dit pas « frigo » (C01-522)", () => {
    const parc = [
      { name: "Frigo cuisine", kind: "refrigerateur" },
      { name: "Tiroir réfrigéré", kind: "refrigerateur" },
      { name: "Congélateur", kind: "congelateur" },
    ];
    expect(equipementsDuType("on a combien de frigos", parc).map((x) => x.name)).toEqual([
      "Frigo cuisine",
      "Tiroir réfrigéré",
    ]);
    expect(equipementsDuType("combien de salaries", parc)).toEqual([]);
  });
  it.each([
    ["Faut-il porter une charlotte ?", "La coiffe en cuisine"],
    ["Un client amène son gâteau", "Un client apporte son gâteau"],
  ])("%s", (q, titre) => expect(usageDemande(normaliser(q))?.titre).toBe(titre));
  it.each(["Combien coûte la charlotte aux fraises ?", "Un cheveu dans le plat"])("%s garde sa réponse", (q) =>
    expect(usageDemande(normaliser(q))?.titre).not.toBe("La coiffe en cuisine"),
  );
});
