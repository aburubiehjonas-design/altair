import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { registreDemande } from "@/lib/ialtair/registres";
import { dangerDit, petitAccident, urgenceDemandee } from "@/lib/ialtair/urgences";

const consigne = (q: string) => dangerDit(q) ?? urgenceDemandee(q) ?? petitAccident(q);

describe("IA.LTAIR, tour 171 : un accident et un autre danger dans la même phrase (C01-631)", () => {
  it.each([
    ["il a fait une chute il y a du gaz", "Odeur de gaz"],
    ["elle a fait une chute et elle ne repond plus", "Une personne ne réagit plus"],
    ["il s est foule le poignet et il y a le feu", "Un feu en cuisine"],
    ["il s est foule le poignet en fuyant le feu", "Un feu en cuisine"],
    ["il a fait une chute dans l escalier", "Une personne blessée ou qui va mal"],
    ["il s est fait une entorse", "Une entorse"],
  ])("« %s »", (q, titre) => expect(consigne(q)?.titre).toBe(titre));
});

describe("IA.LTAIR, tour 171 : cuisine de tous les jours (C01-632 à C01-636)", () => {
  it.each([
    ["je peux mettre une casserole chaude au frigo", "combien de temps pour refroidir"],
    ["j ai mis une casserole chaude au frigo", "combien de temps pour refroidir"],
    ["combien de temps un buffet peut rester sorti", "combien de temps laisser un plat hors du frigo"],
    ["remettre en temperature des plats sous vide", "rechauffer un plat"],
    ["la viande en bas ou en haut du frigo", "ou ranger la viande dans le frigo"],
    ["un cuisinier avec un panaris", "un cuisinier a une plaie infectee au doigt"],
    ["une fuite sous le frigo", "une fuite d eau"],
    ["food truck quelles regles d hygiene", "haccp obligatoire"],
    ["je vends du vin faut une haccp", "haccp obligatoire"],
  ])("« %s »", (q, clair) => {
    expect(enClair(q, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each(["les ecarts les plus frequents cette annee", "les ecarts les plus frequents en novembre"])("« %s »", (q) =>
    expect(registreDemande(q)).toBe("ecarts"),
  );
});
