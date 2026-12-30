/** IA.LTAIR : tour 187, un salarié parle de lui, et les remarques de la relecture sur les tours 184 et 185. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const suite = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let blocs: Awaited<ReturnType<typeof repondre>>["blocs"] = [];
  for (const q of questions) {
    const r: Awaited<ReturnType<typeof repondre>> = await repondre(
      T.ctx,
      q,
      vue,
      avant,
      new Date("2026-12-24T11:00:00Z"),
    );
    avant = r.contexte;
    blocs = r.blocs;
  }
  return blocs;
};
const poser = (q: string) => suite(q);

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-187");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tour 187", () => {
  it.each([
    ["Je travaille quand demain ?", "Mon planning"],
    ["J'ai combien de jours de congés ?", "Vos congés"],
    ["Mon patron refuse mes congés", "Des congés refusés ou changés"],
    ["Mon patron a changé mes vacances", "Des congés refusés ou changés"],
    ["Combien de jours de congés d'affilée ?", "Des congés d'affilée"],
    ["On me demande de venir pendant mes congés", "Travailler pendant ses congés"],
    ["Je suis malade je fais quoi ?", "Vous êtes malade"],
    ["Mon enfant est malade j'ai droit à un jour ?", "Un enfant malade"],
    ["Je me suis coupé au travail", "Vous vous êtes blessé au travail"],
    ["Mon patron me doit de l'argent", "Des heures qui ne sont pas payées"],
    ["Mon patron me paie au noir", "Vous n'êtes pas déclaré"],
    ["Mon chef me crie dessus", "Des cris, des insultes ou du harcèlement au travail"],
    ["J'ai pas eu mon contrat", "Vous n'avez pas reçu votre contrat"],
    ["Je suis en période d'essai je peux partir ?", "Partir pendant la période d'essai"],
    ["Je suis enceinte je dois le dire quand ?", "Vous êtes enceinte"],
    ["Je peux avoir un acompte ?", "Demander un acompte"],
    ["Je peux travailler dans deux restaurants ?", "Travailler pour deux employeurs"],
    ["Je peux voir le salaire des autres ?", "Le salaire des autres"],
    ["Je dois payer la casse ?", "Casse ou perte par un salarié"],
    ["J'arrive en retard je préviens qui ?", "Vous allez être en retard"],
    ["Où je vois ma fiche de paie ?", "Votre fiche de paie"],
    ["Je veux changer de numéro de téléphone", "Changer vos coordonnées"],
    ["Mon CDD finit bientôt il se passe quoi ?", "La fin de votre CDD"],
    ["Mon patron veut me faire signer un papier", "On vous demande de signer un papier"],
    ["Je peux refuser les heures sup ?", "Refuser des heures supplémentaires"],
    ["J'ai droit à une mutuelle ?", "La mutuelle d'un salarié"],
    ["Je peux pointer depuis mon téléphone ?", "Pointer avec un téléphone"],
    ["J'ai fini à 1h je peux reprendre à 9h ?", "Repos entre deux journées"],
  ])("%s", async (question, titre) => {
    expect((await poser(question)).map((b) => b.titre)).toEqual([titre]);
  });
  it.each([
    ["Je suis enceinte et je saigne", /15 ou le 112/],
    ["Je me suis coupé profondément au travail", /15 ou le 112/],
    ["Je suis malade et j'ai mal à la poitrine", /15 ou le 112/],
  ])("garde l'urgence en premier : %s", async (question, attendu) => {
    const [b] = await poser(question);
    expect(b!.titre).not.toMatch(/^Vous /);
    expect(b!.texte).toMatch(attendu);
  });
  it.each(["On me doit de l'argent", "Un client me doit de l'argent"])(
    "parle des clients du restaurant : %s",
    async (q) => {
      expect((await poser(q))[0]!.titre).toBe("Factures de vos clients");
    },
  );
});

describe("IA.LTAIR, remarques de la relecture", () => {
  it("compte les portions une fois la perte retirée", async () => {
    const r = await poser("Combien de portions de 180 g dans 5 kg avec 20 % de pertes ?");
    expect(r[0]!.texte).toMatch(/\b22\b/);
  });
  it("garde le poids et les grammes quand la perte change", async () => {
    const r = await suite("Combien de portions de 180 g dans 5 kg ?", "avec 20 % de pertes ?", "et avec 30 % ?");
    expect(r[0]!.texte).toMatch(/^19 portions de 180 g, une fois 30/);
  });
  it("ne cherche pas la marge d'une voiture dans la carte", async () => {
    const r = await suite("Combien coûte ma voiture ?", "et la marge ?");
    expect(r[0]!.titre).not.toContain("voiture");
  });
  it("refuse le fait maison pour une pizza surgelée", async () => {
    expect((await poser("Je peux écrire fait maison sur une pizza surgelée ?"))[0]!.texte).toMatch(/Non|surgel/);
  });
  it("dit qu'une date n'existe pas", async () => {
    expect(JSON.stringify(await poser("Quels relevés HACCP le 31 novembre ?"))).toMatch(/n'existe pas|n’existe pas/);
  });
  it.each([
    ["Je ferme 3 jours à Noël, combien je perds ?", "du 25 au 27 décembre 2025"],
    ["Si je ferme pour Pâques je perds combien ?", "dimanche 5 avril 2026"],
    ["Si je ferme le 1er janvier je perds combien ?", "jeudi 1er janvier 2026"],
  ])("compare une fermeture à la même fête un an avant : %s", async (question, dates) => {
    expect((await poser(question))[0]!.texte).toContain(dates);
  });
  it("explique qu'une démission ne s'impose pas", async () => {
    const [b] = await poser("Mon patron me demande de démissionner");
    expect(b!.titre).toBe("On vous demande de démissionner");
    expect(b!.certitude).toBe("sure");
  });
});
