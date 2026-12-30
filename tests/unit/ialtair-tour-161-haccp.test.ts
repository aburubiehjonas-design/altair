import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

describe("IA.LTAIR et le HACCP, tour 161", () => {
  it.each([
    ["refroidissement du jour", "les refroidissements d aujourd hui"],
    ["nettoyages faits aujourd hui", "les nettoyages d aujourd hui"],
    ["quels nettoyages aujourd hui", "les nettoyages d aujourd hui"],
    ["etiquettes du jour", "les etiquettes d aujourd hui"],
    ["le refroidissement a dure combien de temps hier", "les refroidissements d hier"],
    ["ecarts a traiter", "quels ecarts sont ouverts"],
    ["ecarts traites cette semaine", "les ecarts clos cette semaine"],
    ["resultat analyse surface", "derniere analyse de labo"],
    ["les prelevements sont bons", "derniere analyse de labo"],
    ["quelle temperature pour rincer la vaisselle", "la temperature du lave vaisselle"],
    ["la friteuse fuit", "la friteuse est en panne"],
    ["je peux faire le releve de ce matin maintenant", "un releve oublie"],
    ["les huitres doivent arriver a combien", "temperature maximum du huitres a la livraison"],
    ["dans quel plat est passe le lot", "comment retrouver les plats faits avec un lot"],
    ["etiquettes a jeter aujourd hui", "quels produits je dois jeter"],
    ["huile changee combien de fois ce mois", "combien de changements d huile ce mois"],
    ["temperature du bain marie", "temperature de maintien au chaud"],
    ["combien de temps garder les videos", "combien de temps on garde les images de la camera"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    "ecarts de caisse a traiter",
    "les prelevements de decembre",
    "resultat de decembre",
    "j ai jete 2 kg de poulet",
  ])("« %s » garde sa réponse", (question) => {
    expect(enClair(question, true)).toBeNull();
  });
});
