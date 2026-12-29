import { describe, expect, it } from "vitest";
import { definir } from "@/lib/ialtair/savoir";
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
    // Tour 138 (C01-526)
    ["La poubelle doit être fermée ?", "La poubelle en cuisine"],
    ["Le lave-main est en panne", "Un lave-mains en panne"],
    ["Ranger les œufs", "Ranger les œufs"],
    ["On peut poser les cartons par terre ?", "Rien de posé par terre"],
    ["Goûter avec la même cuillère", "Goûter un plat"],
  ])("%s", (q, titre) => expect(usageDemande(normaliser(q))?.titre).toBe(titre));
  it.each([
    ["C'est quoi un CCP ?", "Point critique (CCP)"],
    ["C'est quoi un écart ?", "Écart d'hygiène"],
    ["C'est quoi un lot ?", "Numéro de lot"],
  ])("%s", (q, titre) => expect(definir(normaliser(q))?.titre).toBe(titre));
  it("un écart de caisse et les mains gardent leur réponse", () => {
    expect(definir(normaliser("C'est quoi un écart de caisse ?"))?.titre).not.toBe("Écart d'hygiène");
    expect(usageDemande(normaliser("Quand se laver les mains ?"))?.titre).toBe("Le lavage des mains");
  });
  it.each(["Combien coûte la charlotte aux fraises ?", "Un cheveu dans le plat"])("%s garde sa réponse", (q) =>
    expect(usageDemande(normaliser(q))?.titre).not.toBe("La coiffe en cuisine"),
  );
});
