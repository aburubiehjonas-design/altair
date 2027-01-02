import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { petitAccident } from "@/lib/ialtair/urgences";

const BLESSEE = "Une personne blessée ou qui va mal";

describe("IA.LTAIR, tour 174 : une entorse qui n'en est pas une (C01-645)", () => {
  it.each([
    ["il s est fait une entorse avec l os qui sort", BLESSEE],
    ["il s est tordu la cheville et s est cogne la tete", BLESSEE],
    ["il a une entorse et la cheville deformee", BLESSEE],
    ["entorse il ne sent plus son pied", BLESSEE],
    ["il a un os qui sort", BLESSEE],
    ["il s est fait une entorse", "Une entorse"],
    ["combien de temps tenir un garrot", "Poser un garrot"],
    ["l os du gigot depasse du plat", undefined],
    ["commander des garrots", undefined],
  ])("« %s »", (q, titre) => expect(petitAccident(q)?.titre).toBe(titre));
});

it.each(["ou acheter un garrot", "combien coute un garrot", "commander des garrots"])(
  "« %s » parle de la trousse de secours (C01-646)",
  (q) => expect(enClair(q, true)).toBe("il faut un garrot dans la trousse de secours"),
);
