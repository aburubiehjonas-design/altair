import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { IL_FAUT_GERANT, IL_FAUT_SALARIE } from "@/lib/help/il-faut";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 268 : restes du contre-audit de la 3123, et règles au 1er janvier 2027. */
describe("tour 268 : le danger bien compris, et rien quand il n'y en a pas", () => {
  it.each(["je suis dans la chambre froide la porte est fermée", "je suis fermé dans le frigo"])(
    "enfermé : « %s »",
    (q) => expect(helpEmergency(q)?.title).toBe("Une personne enfermée"),
  );
  it("la personne brûlée compte autant que la poubelle", () =>
    expect(helpEmergency("ça brûle dans la poubelle et il est brûlé")?.title).toBe("Un feu et une personne brûlée"));
  it.each([
    "la porte de la chambre froide ne ferme pas et je suis dedans pour ranger",
    "les yaourts sont dans la chambre froide la porte est fermée",
    "le gaz est ouvert normalement",
  ])("pas d'alerte : « %s »", (q) => expect(helpEmergency(q)).toBeNull());
  it.each(["le papier cuisson brûle au four", "papier cuisson brûlé", "le papier brûle"])(
    "pas la règle des déchets : « %s »",
    (q) => expect(gerant(q)).not.toMatch(/brûler des déchets/),
  );
  it("la règle des déchets reste pour qui la demande", () =>
    expect(gerant("je peux brûler mes cartons dehors")).toMatch(/interdit/));
  it("pourboires : sans impôt jusqu'à fin 2029 (loi de finances pour 2027)", () =>
    expect(gerant("les pourboires sont imposés")).toMatch(/fin 2029/));
});

/** Tour 269 : « il faut… ? », « c'est obligatoire… ? », « qu'est-ce que je risque si… ? ». */
describe("tour 269 : la règle et la suite", () => {
  it.each([
    ["il faut se laver les mains tous les combien", /Au savon/],
    ["il faut changer de torchon tous les combien", /à chaque service/],
    ["il faut refroidir un plat en combien de temps", /moins de 2 heures/],
    ["il faut réchauffer à combien", /63 °C/],
    ["il faut mettre quoi sur l'étiquette", /la date limite/],
    ["il faut un certificat pour un jour d'absence", /48 heures/],
    ["qu'est-ce que je risque si je suis en retard", /remarque/],
    ["qu'est-ce que je risque si je ne viens pas", /15 jours/],
    ["qu'est-ce que je risque si je casse quelque chose", /ne peut pas retenir/],
    ["qu'est-ce que je risque si je travaille sans papiers", /vous est dû/],
    ["qu'est-ce que je risque si j'oublie une allergie", /Arrêtez l'assiette/],
    ["c'est obligatoire de faire des heures sup", /payées plus cher/],
    ["c'est obligatoire de travailler à noël", /1er mai/],
    ["c'est obligatoire la visite médicale", /payée/],
    ["c'est obligatoire de manger sur place", /^Non/],
  ])("salarié : « %s »", (q, texte) => expect(salarie(q)).toMatch(texte));

  it.each([
    ["qu'est-ce que je risque si je ne déclare pas un salarié", /45 000 €/],
    ["qu'est-ce que je risque si je ne fais pas les relevés", /N'inventez jamais/],
    ["qu'est-ce que je risque si je licencie sans raison", /prud'hommes/],
    ["c'est obligatoire le ticket de caisse", /25 €/],
    ["c'est obligatoire un menu enfant", /^Non/],
    ["c'est obligatoire la pointeuse", /heures faites par chacun/],
    ["il faut un cdi après combien de cdd", /18 mois/],
  ])("responsable : « %s »", (q, texte) => expect(gerant(q)).toMatch(texte));

  it.each([
    "j'ai une visite médicale demain",
    "le client est en retard qu'est-ce que je risque",
    "changer une étiquette",
    "ranger mes affaires",
    "je suis en retard",
    "mon planning de noël",
  ])("une question voisine ne reçoit pas la règle : « %s »", (q) => {
    expect(IL_FAUT_SALARIE.map((a) => a.text)).not.toContain(salarie(q));
    expect(IL_FAUT_GERANT.map((a) => a.text)).not.toContain(gerant(q));
  });

  it("les réponses restent courtes", () => {
    for (const a of [...IL_FAUT_SALARIE, ...IL_FAUT_GERANT]) expect(a.text.length, a.text).toBeLessThanOrEqual(255);
  });
});
