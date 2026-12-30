import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";
import { emergencyFor } from "@/lib/search/secours";

const numeros = (q: string) => helpEmergency(q)?.numbers ?? [];

/** Audit 360°, chantier 17, tour 253 : « j'ai fait une overdose » ne donnait aucun numéro. */
describe("tour 253 : trop de médicaments, une drogue, un verre drogué", () => {
  it.each([
    "j'ai fait une overdose",
    "un collègue a fait une overdose",
    "surdose",
    "overdose de médicaments",
    "il a pris trop de médicaments",
    "j'ai avalé toute la boîte",
    "elle a avalé des cachets",
    "j'ai avalé tous mes somnifères",
    "j'ai pris 30 dolipranes",
    "j'ai mélangé des médicaments et de l'alcool",
    "j'ai avalé des médicaments pour en finir",
    "il a sniffé et il tremble",
    "mon collègue a pris de la drogue et il est bizarre",
  ])("une surdose : le 15 d'abord, « %s »", (q) => {
    expect(helpEmergency(q)?.title).toMatch(/surdose/i);
    expect(emergencyFor(q)?.numbers[0]).toBe("15");
  });
  it.each(["on m'a drogué", "une cliente a été droguée", "quelqu'un a mis quelque chose dans mon verre"])(
    "droguée à son insu : « %s »",
    (q) => expect(numeros(q)).toEqual(["15", "17", "01 40 05 42 70"]),
  );
  it("trop d'insuline : du sucre, et non « rien à manger »", () =>
    expect(helpEmergency("j'ai pris deux doses d'insuline")?.text).toMatch(/sucre/));
  it.each([
    "elle ne se réveille pas",
    "il bave et ne répond plus",
    "elle respire bizarrement",
    "crise d'asthme",
    "mon commis est tout blanc et transpire",
    "il a perdu un doigt",
    "mon collègue dit qu'il va se foutre en l'air",
  ])("le 15 : « %s »", (q) => expect(numeros(q)).toContain("15"));
  it.each([
    "overdose de travail",
    "une surdose de sel dans la sauce",
    "le frigo ne se réveille pas",
    "la tablette ne se réveille pas",
    "j'ai pris un cachet pour la tête",
    "j'ai pris des cachets pour le mal de tête",
    "où ranger les médicaments",
    "j'ai trop de médicaments dans la trousse",
    "un collègue vend de la drogue",
    "un client a pris toute la bouteille",
    "j'ai trop pris de commandes",
    "un serveur a mis du produit dans le verre",
    "je vais tout foutre en l'air",
  ])("pas une urgence : « %s »", (q) => expect(helpEmergency(q)).toBeNull());
});

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

describe("tour 254 : loyer, augmentation, contrôle, pourboires et heures non pointées", () => {
  it.each([
    ["je ne peux pas payer mon loyer", /plusieurs fois/],
    ["j'ai un retard de loyer", /plusieurs fois/],
    ["le propriétaire augmente le loyer", /suit un indice/],
    ["comment refuser une augmentation", /minimum de sa catégorie/],
    ["l'inspecteur du travail est là", /sans prévenir/],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["un fournisseur veut une augmentation", /minimum de sa catégorie/],
    ["noter le loyer", /plusieurs fois/],
  ])("pas de réponse à côté : « %s »", (q, no) => expect(gerant(q)).not.toMatch(no));
  it.each([
    ["mon collègue me vole mes pourboires", /ni un collègue/],
    ["comment partager les pourboires", /IA.LTAIR/],
    ["on me demande de travailler sans être pointé", /Toute heure/],
    ["on m'a mis à la porte", /12 mois/],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it("un oubli n'est pas un travail caché", () =>
    expect(salarie("je suis parti sans pointer")).not.toMatch(/Toute heure/));
});
