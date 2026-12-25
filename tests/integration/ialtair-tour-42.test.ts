/** IA.LTAIR : imprévus du service et suites de conversation (audit 360°, tour 42, C15-376 à 389). Attendus posés à la main. */
import { beforeAll, describe, expect, it, afterAll } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour42");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour42 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  await createEmployee(A.ctx, {
    establishmentId,
    team: "Cuisine",
    firstName: "Lou",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("imprévus et conseils", () => {
  it.each([
    ["Un salarié est arrivé ivre, je fais quoi ?", /ni travailler ni conduire/],
    ["J'ai un client qui ne paie pas l'addition", /ne le retenez pas de force/],
    ["Est-ce que je dois rembourser un client mécontent ?", /Rien n'oblige/],
    ["Le poisson sent bizarre, je le sers ?", /ne le servez pas/],
    ["Il fait 35 degrés en cuisine, c'est légal ?", /aucune température maximale/],
    ["Un voisin se plaint du bruit", /Allez le voir/],
    ["Comment réduire les no-shows ?", /Rappelez les grandes tables/],
    ["Comment faire baisser ma note d'électricité ?", /Commencez par le froid/],
    ["À quelle fréquence nettoyer la hotte ?", /plan de nettoyage/],
    ["Combien de fois par jour je dois relever les frigos ?", /plan de maîtrise sanitaire/],
    ["Combien de jours d'essai pour un cuisinier ?", /2 mois au plus/],
    ["Comment calculer le prix d'un plat ?", /13,33 € HT, soit 14,66 € TTC/],
    ["Une bouteille achetée 8 €, je la vends combien ?", /26,67 € HT, soit 32,00 € TTC/],
    ["Combien de pizzas pour faire 1000 € si je les vends 12 € ?", /^84 pizzas/],
  ])("%s", async (q, attendu) => {
    expect((await dire(q)).texte).toMatch(attendu);
  });
});

describe("ce que IA.LTAIR ne sait pas", () => {
  it.each([
    "J'ouvre un deuxième restaurant, par où je commence ?",
    "Quel fournisseur me livre le plus souvent ?",
    "Est-ce que je peux fermer à 14h au lieu de 15h ?",
    "Quelle quantité de viande par personne ?",
    "Combien de repas j'ai donnés à l'équipe ?",
  ])("%s", async (q) => {
    expect((await dire(q)).certitude).toBe("absente");
  });
  it("ne donne jamais la facture d'un autre fournisseur", async () => {
    const b = await dire("Quel est le montant de ma dernière facture Metro ?");
    expect(b.texte).toMatch(/Je ne trouve pas de fournisseur « metro »/);
  });
});

describe("questions relues", () => {
  it.each([
    ["Mes heures d'hier ?", "Heures de travail"],
    ["Mon CA de l'année sera de combien ?", "Prévision du chiffre d'affaires"],
    ["Quels produits je dois utiliser en premier ?", "Dates limites"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });
  it("garde les relevés du jour pour une question de relevés", async () => {
    expect((await dire("combien de relevés de température aujourd'hui")).titre).not.toBe("Relever les frigos");
  });
});
