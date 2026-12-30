import { describe, expect, it } from "vitest";
import { dangerDit } from "@/lib/ialtair/urgences";

describe("IA.LTAIR, tour 166 : combien de temps rincer", () => {
  it.each([
    ["combien de temps rincer les yeux apres de la javel", "Un produit chimique avalé, respiré ou reçu"],
    ["combien de temps rincer un oeil avec du degraissant dedans", "Un produit chimique avalé, respiré ou reçu"],
    [
      "combien de temps rincer apres avoir recu du desinfectant sur la peau",
      "Un produit chimique avalé, respiré ou reçu",
    ],
    ["combien de temps rincer une brulure", "Une brûlure à soigner tout de suite"],
    ["je me suis brule combien de temps sous l eau", "Une brûlure à soigner tout de suite"],
  ])("« %s »", (q, titre) => expect(dangerDit(q)?.titre).toBe(titre));

  it.each([
    "combien de temps laisser le degraissant sur la hotte",
    "combien de temps garder le savon noir",
    "rincer le bras du lave vaisselle avec un degraissant",
    "combien de jours d arret pour une brulure",
    "combien de brulures cette annee",
    "laver la peau des legumes",
  ])("« %s » n'est pas une urgence", (q) => expect(dangerDit(q)).toBeNull());
});
