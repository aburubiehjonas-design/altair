import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

describe("IA.LTAIR, tour 170 : registres demandés comme on parle (C01-626 à C01-630)", () => {
  it.each([
    ["quel fournisseur a eu le plus de refus", "quel fournisseur a ete refuse"],
    ["combien de kilos refuses ce mois ci", "quelles livraisons ont ete refusees"],
    ["qui n a rien releve cette semaine", "qui fait le plus de releves"],
    ["combien de releves ont ete corriges", "comment corriger un releve"],
    ["qui a corrige un releve hier", "qui fait le plus de releves"],
    ["les ecarts qui reviennent", "les ecarts les plus frequents"],
    ["quel ecart traine depuis le plus longtemps", "quels ecarts sont ouverts"],
    ["on a des plats temoins de samedi", "combien de plats temoins samedi"],
    ["l huile de la friteuse a quel age", "quand a t on change l huile"],
    ["quel lot de creme on a ouvert", "les etiquettes de creme"],
    ["il demande les temperatures du mois dernier", "les temperatures du mois dernier"],
    ["il veut voir les bons de livraison", "les livraisons recues"],
    ["mes salaries sont formes hygiene", "qui est forme a l hygiene"],
    ["le plan de nettoyage de la semaine", "quels nettoyages restent a faire"],
    ["livraison a domicile quelles temperatures", "temperature de livraison des plats chauds"],
  ])("« %s »", (q, clair) => {
    expect(enClair(q, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each(["quels ecarts trainent depuis plus d un mois", "il veut voir les temperatures"])(
    "« %s » garde sa réponse",
    (q) => expect(enClair(q, true)).toBeNull(),
  );
});
