import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

describe("IA.LTAIR et le HACCP, tour 165 : questions dites à voix haute", () => {
  it.each([
    ["reste quoi comme menage", "quels nettoyages restent a faire"],
    ["y a quoi a faire en hygiene la maintenant", "que reste t il a faire en haccp"],
    ["les dates courtes", "quels produits periment bientot"],
    ["la livraison etait chaude", "une livraison arrivee trop chaude"],
    ["on a refuse quoi cette semaine", "quelles livraisons refusees cette semaine"],
    ["on risque quoi si on fait pas les releves", "que risque t on lors d un controle d hygiene"],
    ["steak hache cuisson a coeur", "temperature de cuisson du steak hache"],
    ["rechauffer une soupe a combien", "temperature pour rechauffer un plat"],
    ["combien de temps hors du frigo", "combien de temps un plat peut rester hors du frigo"],
    ["la viande crue au dessus ou en dessous", "comment ranger la chambre froide"],
    ["torchon ou papier", "comment se laver les mains"],
    ["un client dit que c etait pas frais", "un client dit que le plat n est pas frais"],
    ["le client dit que c etait pas frais", "un client dit que le plat n est pas frais"],
    ["temperature du congelo", "temperature du congelateur"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    "on risque quoi si on paie en retard",
    "on a refuse une cliente",
    "on a refuse quoi comme conges",
    "la livraison de demain",
  ])("« %s » garde sa réponse", (question) => {
    expect(enClair(question, true)).toBeNull();
  });
});
