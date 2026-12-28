import { describe, expect, it } from "vitest";
import { guidesFor, searchHelp } from "@/lib/help";
import { guidesAfter, helpEmergency, lifeAtRisk } from "@/lib/help/urgence";

/** Tour 132 (chantier 17) : 25 urgences sur 30 donnaient un guide sans rapport, ou rien. */
describe("une urgence écrite dans l'aide", () => {
  it.each([
    ["un client a fait un malaise", "15"],
    ["le plongeur a eu un malaise", "15"],
    ["mon commis s'est brûlé la main", "15"],
    ["quelqu'un s'étouffe dans la salle", "15"],
    ["une cliente fait une allergie", "15"],
    ["une cliente s'est évanouie", "15"],
    ["un client ne respire plus", "15"],
    ["un client fait une attaque cardiaque", "15"],
    ["le chef a eu une attaque cardiaque", "15"],
    ["un client fait une crise cardiaque", "15"],
    ["un client a avalé une arête", "15"],
    ["il y a le feu dans la cuisine", "18"],
    ["ça sent le gaz", "18"],
    ["quelqu'un est enfermé dans la chambre froide", "18"],
    ["bagarre en salle", "17"],
    ["on nous braque", "17"],
    ["mon chef me touche", "17"],
    ["un client m'a touché les fesses", "17"],
    ["un client harcèle une serveuse", "17"],
    ["une serveuse s'est fait toucher par un client", "3919"],
    ["je me suis fait frapper par un client", "17"],
    ["un client est bourré et veut pas partir", "17"],
    ["l'alarme incendie sonne", "18"],
    ["il y a de la fumée dans la réserve", "18"],
    ["j'ai reçu de l'huile bouillante", "112"],
    ["on vient de se faire braquer", "17"],
    ["un homme avec un couteau", "17"],
    ["un client a sorti un couteau", "17"],
    ["quelqu'un a sorti un couteau en salle", "17"],
    ["un mec nous menace avec une lame", "17"],
    ["une cliente m'attaque avec une bouteille", "17"],
    ["il a pointé une arme sur moi", "17"],
    ["un type est entré avec un pistolet", "17"],
    ["quelqu'un se bat en salle", "17"],
    ["un homme avec un couteau dans la cuisine", "17"],
    ["un voleur est dans la réserve", "17"],
    ["mon collègue m'a tapé", "17"],
    ["deux clients se battent", "17"],
    ["un client casse tout", "17"],
    ["un enfant a disparu dans le restaurant", "17"],
    ["j'en peux plus je veux en finir", "3114"],
  ])("« %s » : le %s d'abord", (q, number) => {
    const e = helpEmergency(q);
    expect(lifeAtRisk(e)).toBe(true);
    expect(e!.numbers).toContain(number);
  });

  it.each([
    "j'ai commencé une commande et je n'en veux plus",
    "ma femme a accouché",
    "étouffée de crevettes",
    "le serveur a tapé une commande",
    "couper la viande avec un couteau",
    "le chef a sorti le couteau à pain",
    "j'ai sorti un couteau du tiroir",
    "le mixeur avec une lame cassée",
    "le client a tapé sur la table",
    "ce plat nous attaque la marge",
    "acheter un couteau à pain",
    "on se bat pour avoir des avis",
    "on attaque le service à 19 h",
    "former l'équipe en cas de braquage",
    "mon chef me touche deux mots du planning",
    "le client a touché l'écran de la borne",
    "je touche une prime",
    "truite fumée dans la réserve",
    "ranger le saumon fumé en chambre froide",
    "crabes bourrés de mayonnaise",
    "l'alarme du frigo sonne",
    "changer la pile de l'alarme incendie qui sonne",
    "prix d'un couteau de chef",
    "risque de brûlure",
    "arrêt après une brûlure grave",
    "petite coupure au doigt, je la note où",
    "Noter des travaux et qui fait quoi en cas d'incendie",
    "déclarer un accident",
    "imprimer le planning",
    "un client de ma connaissance veut une remise",
    "personne ne vient travailler",
    "un client en crise de nerfs",
  ])("« %s » n'est pas une urgence", (q) => expect(helpEmergency(q)).toBeNull());

  it("une fuite d'eau garde ses guides : aucun numéro à appeler", () => {
    const e = helpEmergency("le lave-vaisselle fuit");
    expect(e).not.toBeNull();
    expect(lifeAtRisk(e)).toBe(false);
  });

  it("à côté d'une urgence, seulement ce qu'il faut faire ensuite", () => {
    const guides = guidesFor({ can: () => true, open: () => true });
    const after = (q: string) => guidesAfter(searchHelp(q, guides).guides).map((g) => g.slug);
    expect(after("mon commis s'est ébouillanté")).toContain("declarer-un-accident-du-travail");
    expect(after("un monsieur est tombé dans les pommes")).toEqual([]);
  });
});
