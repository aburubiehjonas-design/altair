import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { dangerDit } from "@/lib/ialtair/urgences";

describe("IA.LTAIR, tour 169 : gestes de secours demandés par leur nom (C01-621 à C01-625)", () => {
  it.each([
    ["combien de temps tenir un garrot", "Poser un garrot"],
    ["comment faire un garrot", "Poser un garrot"],
    ["combien de massages cardiaques par minute", "Le massage cardiaque"],
    ["combien de temps mettre de la glace sur une entorse", "Une entorse"],
    ["je me suis tordu la cheville", "Une entorse"],
    ["un client a fait une chute dans l escalier", "Une personne blessée ou qui va mal"],
    ["mal de dos en portant une caisse", "Une personne blessée ou qui va mal"],
    ["combien de temps surveiller un client apres une allergie", "Une réaction allergique"],
    ["il ne respire plus combien de temps masser", "Une personne ne réagit plus"],
  ])("« %s »", (q, titre) => expect(dangerDit(q)?.titre).toBe(titre));

  it.each([
    "combien de temps attendre avant de servir un client allergique",
    "le chiffre d affaires a fait une chute",
    "le ca a fait une belle chute",
    "garrot d agneau",
    "j ai une entorse",
    "un salarie en arret pour une entorse",
    "formation massage cardiaque",
  ])("« %s » n'est pas une urgence", (q) => expect(dangerDit(q)).toBeNull());

  it.each([
    ["dlc de la semaine prochaine", "quels produits periment la semaine prochaine"],
    ["dlc semaine prochaine", "quels produits periment la semaine prochaine"],
    ["les dlc de janvier", "quels produits periment en janvier"],
    ["combien de temps attendre avant de servir un client allergique", "comment servir un client allergique"],
    ["combien de temps garder un pansement", "je me suis coupe le doigt"],
  ])("« %s »", (q, clair) => expect(enClair(q, true)).toBe(clair));
});
