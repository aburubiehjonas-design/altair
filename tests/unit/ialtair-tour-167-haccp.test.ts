import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { dangerDit } from "@/lib/ialtair/urgences";

describe("IA.LTAIR, tour 167 : la durée d'un geste de secours (C01-615)", () => {
  it.each([
    ["combien de temps appuyer sur une plaie qui saigne", "Une coupure"],
    ["combien de temps comprimer une coupure", "Une coupure"],
    ["combien de claques dans le dos quand on s etouffe", "Une personne s'étouffe"],
    ["combien de temps aerer apres une fuite de gaz", "Odeur de gaz"],
    ["combien de temps aerer apres avoir melange javel et vinaigre", "Un produit chimique avalé, respiré ou reçu"],
    ["il a bu du produit combien de temps avant d appeler", "Un produit chimique avalé, respiré ou reçu"],
    ["combien de temps surveiller un client apres une allergie", "Une réaction allergique"],
  ])("« %s »", (q, titre) => expect(dangerDit(q)?.titre).toBe(titre));

  it.each([
    "combien de temps garder les fiches allergenes",
    "combien de temps un salarie blesse est absent",
    "combien de temps dure une coupure entre deux services",
    "combien d allergenes sur la carte",
  ])("« %s » n'est pas une urgence", (q) => expect(dangerDit(q)).toBeNull());

  it("du sang dans un plat : l'aliment, sauf si quelqu'un est blessé (C01-616)", () => {
    expect(dangerDit("il y a du sang dans la salade")).toBeNull();
    expect(dangerDit("le commis saigne il y a du sang dans la salade")?.titre).toBe("Une personne saigne beaucoup");
    expect(dangerDit("du sang partout sur le sol")?.titre).toBe("Une personne saigne beaucoup");
  });

  it.each([
    ["combien de temps garder les fiches allergenes", "combien de temps garder les releves de temperature"],
    ["un cuisinier malade revient quand", "quand un salarie malade peut revenir en cuisine"],
    ["temps de pose du desinfectant", "combien de temps laisser agir le desinfectant"],
    ["pansement en cuisine", "je me suis coupe le doigt"],
  ])("« %s » (C01-617)", (q, clair) => {
    expect(enClair(q, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });
});
