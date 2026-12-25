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
    ["Combien de cafés vendus hier ?", "c'est combien d'argent ?", /cafes/i],
  ])("%s puis %s", async (q, puis, attendu) => {
    await dire(q);
    expect((await dire(puis, suite)).titre).toMatch(attendu);
  });
});
