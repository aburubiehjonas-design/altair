import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 248 : restes de la relecture de la PR 3025, et questions jamais essayées. */
describe("tour 248 : questions du responsable", () => {
  it.each([
    ["un serveur a mis un coup de tête à un client", /victime/],
    ["mon cuisinier a frappé un livreur", /victime/],
    ["le commis a frappé un serveur", /accident du travail/],
    ["j'ai été viré", /prud'hommes/],
    ["un client a payé deux fois", /même carte/],
    ["un client a été débité deux fois", /même carte/],
    ["comment baisser ma facture d'électricité", /médiateur national de l'énergie/],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    "le commis a donné un coup de pied dans la porte",
    "un coup de poing dans le mur",
    "le serveur a frappé à la porte d'un client",
    "un client a payé avec deux cartes",
  ])("ni bagarre, ni remboursement : « %s »", (q) => expect(gerant(q)).not.toMatch(/Séparez-les|même carte/));
});

describe("tour 248 : questions du salarié", () => {
  it.each([
    ["j'ai renversé une bouteille on me la fait payer", /interdit/],
    ["j'ai cassé des verres et on me les retire de ma paie", /interdit/],
    ["j'attends un bébé", /examens/],
    ["j'ai été viré", /prud'hommes/],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it("« j'ai cassé un verre » garde sa réponse", () => expect(salarie("j'ai cassé un verre")).toMatch(/pelle/));
  it("« ma main a touché le four » : une brûlure", () =>
    expect(helpEmergency("ma main a touché le four")?.title).toBe("Une brûlure"));
});
