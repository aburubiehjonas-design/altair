import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { dangerDit, petitAccident, urgenceDemandee } from "@/lib/ialtair/urgences";

const consigne = (q: string) => dangerDit(q) ?? urgenceDemandee(q) ?? petitAccident(q);

describe("IA.LTAIR, tour 169 : gestes de secours demandés par leur nom (C01-621 à C01-625)", () => {
  it.each([
    ["combien de temps tenir un garrot", "Poser un garrot"],
    ["comment faire un garrot", "Poser un garrot"],
    ["combien de massages cardiaques par minute", "Faire un massage cardiaque"],
    ["combien de temps mettre de la glace sur une entorse", "Une entorse"],
    ["entorse au travail", "Une entorse"],
    ["je me suis tordu la cheville", "Une entorse"],
    ["un client a fait une chute dans l escalier", "Une personne blessée ou qui va mal"],
    ["mal de dos en portant une caisse", "Une personne blessée ou qui va mal"],
    ["combien de temps surveiller un client apres une allergie", "Une réaction allergique"],
    ["il ne respire plus combien de temps masser", "Une personne ne réagit plus"],
  ])("« %s »", (q, titre) => expect(consigne(q)?.titre).toBe(titre));

  // Le danger le plus grave de la phrase passe toujours avant l'entorse, la chute ou le garrot.
  it.each([
    ["il a une entorse et il ne respire plus", "Une personne ne réagit plus"],
    ["il s est tordu la cheville et il a perdu connaissance", "Une personne ne réagit plus"],
    ["il a fait une chute il ne respire plus", "Une personne ne réagit plus"],
    ["elle a fait une chute elle est inconsciente", "Une personne ne réagit plus"],
    ["le chef a fait une chute il saigne beaucoup", "Une personne saigne beaucoup"],
    ["il saigne beaucoup faut il un garrot il ne respire plus", "Une personne ne réagit plus"],
    ["combien de temps garder le garrot il ne respire plus", "Une personne ne réagit plus"],
    ["elle a fait une chute dans la chambre froide elle est enfermee", "Une personne enfermée"],
    ["il a fait une chute dans l huile bouillante", "Une brûlure à soigner tout de suite"],
    ["une entorse et il fait une crise d epilepsie", "Une personne va très mal"],
  ])("« %s » : le plus grave d'abord", (q, titre) => expect(consigne(q)?.titre).toBe(titre));

  it.each([
    "la serveuse a fait une chute de velo elle est absente",
    "combien de temps attendre avant de servir un client allergique",
    "le chiffre d affaires a fait une chute",
    "le ca a fait une belle chute",
    "garrot d agneau",
    "j ai une entorse",
    "un salarie en arret pour une entorse",
    "formation massage cardiaque",
  ])("« %s » n'est pas une urgence", (q) => expect(consigne(q)).toBeNull());

  it.each([
    ["dlc de la semaine prochaine", "quels produits periment la semaine prochaine"],
    ["dlc semaine prochaine", "quels produits periment la semaine prochaine"],
    ["les dlc de janvier", "quels produits periment en janvier"],
    ["combien de temps attendre avant de servir un client allergique", "comment servir un client allergique"],
    ["combien de temps garder un pansement", "je me suis coupe le doigt"],
  ])("« %s »", (q, clair) => expect(enClair(q, true)).toBe(clair));
});
