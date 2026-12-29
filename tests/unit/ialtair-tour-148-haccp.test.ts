import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

/** Tour 148 (C01-551, C01-552) : questions de cuisine qui recevaient la réponse d'un autre sujet. */
describe("questions HACCP de tous les jours, tour 148", () => {
  it.each([
    ["est ce que tout a ete fait ce matin", "que reste t il a faire en haccp"],
    ["il manque quoi pour finir la journee", "que reste t il a faire en haccp"],
    ["la livraison de ce matin etait a quelle temperature", "combien de receptions controlees ce matin"],
    ["quelles sondes sont a etalonner", "quand verifier les thermometres"],
    ["la chambre froide est montee a combien cette nuit", "les temperatures du chambre froide depuis hier"],
    ["depuis quand la chambre froide est hors temperature", "depuis quand le chambre froide est trop chaud"],
    ["quel etait le releve du frigo cuisine hier matin", "temperature du frigo cuisine hier"],
    [
      "le frigo cuisine a depasse combien de fois ce mois ci",
      "combien de releves hors limites du frigo cuisine ce mois ci",
    ],
    ["le nettoyage de la trancheuse a ete fait", "le nettoyage de la trancheuse est fait"],
    ["quel plat a mis trop de temps a refroidir", "quels refroidissements ont ete rates"],
    ["combien de temps il reste pour la mayonnaise", "c est quand la dlc de la mayonnaise"],
    ["les resultats du dernier labo", "derniers resultats d analyse"],
    ["quel est notre point faible en haccp", "quels ecarts reviennent le plus souvent"],
    ["est ce qu on s ameliore en hygiene", "combien d ecarts par mois"],
    ["qui oublie le plus souvent les releves", "on a oublie les releves ce mois ci"],
    ["maree fictive a livre quoi cette semaine", "les receptions de maree fictive cette semaine"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    // Une phrase réécrite ne l'est pas une seconde fois.
    expect(enClair(clair, true)).toBeNull();
  });

  it.each([
    "combien de jours il reste pour finir mes conges",
    "combien de temps il reste avant la fermeture",
    "quel est notre point faible",
    "est ce qu on s ameliore",
    "on a livre quoi hier",
    "la livraison de ce matin etait a quelle heure",
  ])("« %s » n'est pas réécrite", (question) => {
    expect(enClair(question, true)).toBeNull();
  });
});
