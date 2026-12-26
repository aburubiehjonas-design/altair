/** IA.LTAIR : comparaisons, conseils développés, acomptes et suites (audit 360°, tour 55, C15-476 à 483). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { motsOublies } from "@/lib/ialtair/mots-oublies";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const AUJOURDHUI = "2026-12-24";
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre dans la même conversation ; rend la dernière réponse. */
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date(`${AUJOURDHUI}T11:00:00Z`));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour55");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour55 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("le bon sujet (C15-476 à 480)", () => {
  it.each([
    ["Un contrôleur est là, je lui montre quoi ?", "Lors d'un contrôle d'hygiène"],
    ["Quel pourcentage de TVA sur la bière ?", "Taux de TVA"],
    ["Combien d'heures de ménage par semaine ?", "Les heures par tâche"],
    ["Le lave-vaisselle est à 50 degrés, c'est grave ?", "La température du lave-vaisselle"],
    ["Mon chef veut une avance de 300 euros", "Acompte ou avance sur salaire"],
    ["Un fournisseur veut un acompte", "Un acompte demandé par un fournisseur"],
    ["Je fais quoi du bon de livraison ?", "Le bon de livraison"],
    ["Montre-moi les heures sup de décembre", "Heures supplémentaires"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it.each([
    ["Combien de couverts demain midi, à ton avis ?", "reservations"],
    ["Est-ce que je gagne assez pour embaucher un cuisinier ?", "personnel"],
    ["Combien d'avis négatifs ?", "avis"],
    ["Combien de TVA sur mes ventes ?", "tva"],
    ["Le lave-vaisselle est en panne", "pannes"],
  ])("%s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
});

describe("une charge que la réponse ne connaît pas (C15-481)", () => {
  const charges = {
    sujet: "charges",
    titre: "Charges",
    texte: "107 166,34 € de charges. Loyer : 100 €",
    portee: null,
    certitude: "sure",
  } as Bloc;
  it.each([
    ["combien je depense en emballages", ["emballages"]],
    ["combien coutent les emballages", ["emballages"]],
    ["combien je depense par mois", []],
    ["combien je paye en loyer", []],
  ])("%s", (question, oublies) => {
    expect(motsOublies(question, [charges])).toEqual(oublies);
  });
  it("une charge reconnue sous un autre nom ne se signale pas", () => {
    const b = { ...charges, texte: "Nettoyage et maintenance : 864,15 € HT." };
    expect(motsOublies("combien m a coute le plombier", [b])).toEqual([]);
  });
});

describe("la conversation se suit (C15-482, C15-483)", () => {
  const suite = (texte: string, sujet: string, quand = "") =>
    relireSuite(texte, { sujets: [sujet], question: "x", quand, contre: null } as never);
  it("développe un conseil", () => {
    expect(suite("developpe le premier", "rentabilite", "novembre")).toBe(
      "pistes de rentabilite piste numero 1 novembre",
    );
    expect(suite("et le deuxieme", "rentabilite")).toBe("pistes de rentabilite piste numero 2");
    expect(suite("explique moi le dernier conseil", "rentabilite")).toBe("pistes de rentabilite piste numero derniere");
  });
  it("les avis sans réponse", () => {
    expect(suite("repondu a tous", "avis")).toBe("combien d avis sans reponse");
  });
  it("ne compare pas un mois à une seule journée", async () => {
    expect((await dire("Le CA de novembre", "c'est mieux que samedi ?")).texte).not.toMatch(/× ?\d/);
  });
});
