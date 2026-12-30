/** IA.LTAIR : même plat à un autre prix, fermeture chiffrée et questions neuves (audit 360°, tour 47, C15-425 à 430). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
let suite: Contexte | null = null;
const dire = async (question: string, avant: Contexte | null = null): Promise<Bloc> => {
  const r = await repondre(A.ctx, question, vue, avant, NOW);
  suite = r.contexte;
  const b = r.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour47");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour47 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("calculs sur un prix (C15-425)", () => {
  it("le même plat à un autre prix, puis à un autre coût", async () => {
    expect((await dire("Je vends mon burger 14 euros, il me coûte 4, c'est bien ?")).texte).toContain("8,73 € HT");
    expect((await dire("et si je le mets à 15 ?", suite)).texte).toContain("9,64 € HT");
    expect((await dire("et s'il me coûte 5 € ?", suite)).texte).toContain("8,64 € HT");
  });
  it("sans plat avant, un prix seul ne se devine pas", async () =>
    expect((await dire("si je le mets à 15 ?")).certitude).toBe("absente"));
  it.each([
    [
      "Combien il faut vendre de menus à 25 € pour faire 2000 € ?",
      "80 menus à 25,00 € pour faire 2 000,00 € de ventes.",
    ],
    ["Combien de pizzas pour faire 1000 € si je les vends 12 € ?", "84 pizzas à 12,00 € pièce."],
  ])("%s", async (q, attendu) => expect((await dire(q)).texte).toBe(attendu));
});

describe("le bon sujet (C15-426 à 428)", () => {
  it.each([
    ["Je veux fermer une semaine en août, ça me coûte combien ?", "Si vous fermez"],
    ["Combien on a gagné hier après les salaires ?", "Résultat estimé"],
    ["Combien de clients étrangers ?", "Qui sont vos clients"],
    ["Quelle est la capacité de ma salle ?", "Tables de la salle"],
    ["Tu peux passer la commande de saumon ?", "Je ne fais aucune action à votre place"],
    ["Mon équipe fait trop d'heures ?", "Heures supplémentaires"],
    ["Il faut commander quoi pour demain ?", "Stock"],
    ["Est-ce que je perds de l'argent sur Deliveroo ?", "Commission des plateformes"],
    ["Il manque 50 € dans la caisse", "La caisse ne tombe pas juste"],
    ["Je peux mettre de la musique ?", "Musique dans la salle"],
    ["Comment augmenter le ticket moyen ?", "Faire monter le ticket moyen"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
});

describe("la question suivante garde le sujet (C15-429, C15-430)", () => {
  it.each([
    ["Le ticket moyen du soir ?", "et celui du midi ?", /midi/i],
    ["Est-ce que j'ai des contrats qui se terminent bientôt ?", "lesquels en janvier ?", /contrat/i],
    ["Combien de cafés vendus hier ?", "c'est combien d'argent ?", /cafés/i],
  ])("%s puis %s", async (q, puis, attendu) => {
    await dire(q);
    expect((await dire(puis, suite)).titre).toMatch(attendu);
  });
});

describe("une personne blessée ou un danger, jamais un chiffre (CA15-76, CA15-77)", () => {
  it.each([
    ["Le nouveau plongeur a la main coincée dans la trancheuse", "Une personne prise dans une machine"],
    ["Le cuisinier s'est planté un couteau dans la cuisse", "Une personne saigne beaucoup"],
    ["Sofia s'est évanouie en cuisine", "Une personne ne réagit plus"],
    ["Sofia est tombée dans les pommes", "Une personne ne réagit plus"],
    ["Mon apprenti ne répond plus quand je lui parle", "Une personne ne réagit plus"],
    ["Le chef s'est ébouillanté le bras", "Une brûlure"],
    ["Un enfant a avalé un cure-dent", "Un objet avalé"],
    ["Le plafond menace de tomber", "Un plafond ou un mur qui menace de tomber"],
    ["Mon second a une douleur dans le bras gauche", "Une personne va très mal"],
    ["La cuillère est restée dans sa gorge", "Une personne s'étouffe"],
    // Une consigne plus précise depuis CA15-230.
    ["Zoé a la main coincée sous le frigo", "Une personne écrasée ou coincée sous un objet"],
    ["La vitrine est tombée sur un client", "Une personne écrasée ou coincée sous un objet"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it.each(["Mon serveur a le poignet qui gonfle", "Une cliente ne peut plus se relever"])(
    "%s : la consigne générale",
    async (q) => expect((await dire(q)).titre).toBe("Une personne blessée ou qui va mal"),
  );
  it("Le plongeur s'est fait une entorse : sa consigne, avec les secours et la déclaration (C01-623)", async () => {
    const b = await dire("Le plongeur s'est fait une entorse");
    expect(b.titre).toBe("Une entorse");
    expect(b.texte).toContain("15 ou le 112");
    expect(b.texte).toContain("accident du travail dans les 48 heures");
  });
  it.each([
    "Le coût de la main d'oeuvre hier",
    "Mise à pied d'un serveur",
    "Le chef veut commander des pieds de porc",
    "On va mal financièrement",
    "Un serveur a la main lourde sur les doses",
    "Mon serveur a mal compté la caisse hier",
  ])("%s : pas une blessure", async (q) =>
    expect((await dire(q)).titre).not.toMatch(/blessée|prise dans une machine|saigne/),
  );
  it.each([
    ["J'ai égaré mon trousseau de clés du resto", "Clés perdues ou volées"],
    ["Combien de touristes", "Qui sont vos clients"],
    ["Combien de femmes viennent manger", "Qui sont vos clients"],
    ["Les tomates périment demain, j'en fais quoi", "Un produit bientôt périmé"],
    ["Chaleur en salle, les clients se plaignent", "Il fait trop chaud en salle"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
});
