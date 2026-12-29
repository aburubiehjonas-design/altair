import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

/** Tour 149 (C01-553) : « quels refroidissements je dois finir » donnait les factures à payer. */
describe("questions HACCP de tous les jours, tour 149", () => {
  it.each([
    ["le poisson est arrive a quelle temperature", "les receptions de poisson"],
    ["la viande est arrivee ce matin a combien", "les receptions de viande ce matin"],
    ["a quelle temperature est arrivee la viande", "les receptions de viande"],
    ["quels refroidissements je dois finir", "quels refroidissements sont en cours"],
    ["la blanquette refroidit depuis quand", "quels refroidissements sont en cours"],
    ["l huile est a combien de composes polaires", "dernier controle d huile"],
    ["pourquoi mon score haccp a baisse", "suis je pret pour un controle"],
    ["a quelle heure faut relever les frigos", "a quelle heure sont les releves"],
    ["les pertes de cette semaine pour dlc depassee", "combien de produits jetes cette semaine"],
    ["la date du jambon", "c est quand la dlc de la jambon"],
    ["reimprimer une etiquette", "comment refaire une etiquette"],
    ["qu est ce qu on nettoie le lundi", "quels nettoyages restent a faire"],
    ["moyenne du frigo cuisine cette semaine", "la moyenne des temperatures du frigo cuisine cette semaine"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each(["la date du virement", "la moyenne des ventes cette semaine", "le colis est arrive ce matin"])(
    "« %s » n'est pas réécrite",
    (question) => {
      expect(enClair(question, true)).toBeNull();
    },
  );
});
