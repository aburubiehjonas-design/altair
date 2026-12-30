import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 255 : « il a trop bu et il dort » ouvrait le guide du stock qui dort. */
describe("tour 255 : quelqu'un qui a trop bu", () => {
  it.each([
    "il a trop bu et il dort",
    "un client a trop bu et vomit",
    "il est ivre mort",
    "un homme ivre est allongé par terre",
    "elle a trop bu et elle a froid",
  ])("le 15 : « %s »", (q) => {
    expect(helpEmergency(q)?.title).toBe("Une personne qui a trop bu");
    expect(helpEmergency(q)?.numbers).toEqual(["15", "112"]);
  });
  it("sans réaction, la consigne du coma passe avant", () =>
    expect(helpEmergency("il a trop bu et ne se réveille pas")?.title).toBe("Une personne ne réagit plus"));
  it("« il a pris tout le doliprane de la trousse »", () =>
    expect(helpEmergency("il a pris tout le doliprane de la trousse")?.title).toMatch(/surdose/));
  it("un enfant ébouillanté", () =>
    expect(helpEmergency("un enfant s'est renversé du thé dessus")?.title).toBe("Une brûlure"));
  it.each(["le stock qui dort", "le poisson a trop bu de sauce", "renverser du café sur la nappe"])(
    "pas une urgence : « %s »",
    (q) => expect(helpEmergency(q)).toBeNull(),
  );
});

describe("tour 255 : questions de tous les jours", () => {
  it.each([
    ["un dealer vend de la cocaïne devant le resto", /le 17/],
    ["j'ai trouvé un sachet de poudre", /n'y touchez pas/],
    ["un client a trop bu", /la loi l'interdit/],
    ["un sans-abri dort devant la porte", /115/],
    ["service compris ou pas", /prix service compris/],
    ["un client a sali sa veste à cause de nous", /pressing/],
    ["un bébé pleure et les clients se plaignent", /sans reproche/],
    ["apporter son gâteau d'anniversaire", /allergies/],
    ["il gèle devant la porte", /salez l'entrée/],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["j'ai trouvé un joint de porte cassé", /le 17/],
    ["la facture d'eau du robinet", /service compris/],
    ["un client a laissé un avis il était bourré", /la loi l'interdit/],
  ])("pas de réponse à côté : « %s »", (q, no) => expect(gerant(q)).not.toMatch(no));
  it.each([
    ["je veux refuser la mutuelle", /déjà couvert/],
    ["un client me demande mon numéro", /pouvez dire non/],
    ["un client m'a insulté", /même ton/],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));
});
