import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

describe("IA.LTAIR et le HACCP, tour 164 : comment faire", () => {
  it.each([
    ["modifier le pms", "comment modifier le pms"],
    ["ajouter une sonde connectee", "comment relier une sonde de temperature"],
    ["je viens d un autre logiciel haccp", "comment reprendre l historique de votre ancien logiciel"],
    ["modifier la liste de fermeture", "comment changer une liste de controle"],
    ["la tablette demande qui etes vous", "comment choisir son prenom sur la tablette d hygiene"],
    ["on est ferme demain pour les releves", "comment indiquer les jours de fermeture"],
    ["comparer mes deux restaurants en hygiene", "comment voir l hygiene de tous ses restaurants"],
    ["ajouter un releve le midi", "comment regler les heures des releves"],
    ["ou mettre le rapport du labo", "comment ajouter une analyse de labo"],
    ["ca marche sans internet", "comment faire les releves sans reseau"],
    ["la visite blanche c est quoi", "comment faire une visite blanche"],
    ["qui peut valider un ecart", "comment traiter une action corrective"],
    ["mettre un frigo en pause", "comment ne plus suivre un frigo"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each(["comparer mes deux restaurants", "le frigo est en panne", "ventes sans internet", "imprimer le planning"])(
    "« %s » garde sa réponse",
    (question) => {
      expect(enClair(question, true)).toBeNull();
    },
  );
});
