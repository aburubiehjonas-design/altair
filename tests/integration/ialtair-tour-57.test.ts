/** IA.LTAIR : un appareil froid décrit en panne ne reçoit jamais un ancien relevé (audit 360°, tour 57, CA15-87). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { appareilDecrit } from "@/lib/ialtair/froid";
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
  A = await makeTenant("Tour57");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour57 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("un défaut décrit demande de mesurer (CA15-87)", () => {
  it.each([
    "La chambre froide est chaude ce matin",
    "Les produits du congélateur ont décongelé",
    "La glace a fondu dans le congélateur",
    "La viande du congélateur est molle",
    "Le congélateur givre beaucoup",
    "Le frigo ne fait plus de froid",
    "Le frigo est tiède",
    "Le frigo ne ferme plus",
    "Il y a de l'eau sous le frigo",
    "Le frigo fait un bruit bizarre",
    "Le lait du frigo a tourné",
    "La porte du congélateur est restée ouverte toute la nuit",
    "Le congélateur a dégivré tout seul",
    "La température du frigo monte",
    "C'est grave si le congélateur givre ?",
    "Mon frigo a rendu l'âme",
  ])("%s", async (question) => {
    const r = await dire(question);
    expect(r.titre).toBe("Un appareil froid à vérifier");
    expect(r.texte).toMatch(/^Mesurez la température maintenant/);
  });
  it("des surgelés mous se contrôlent à l'arrivée", async () => {
    expect((await dire("Les surgelés sont arrivés mous")).titre).toBe("Livraison trop chaude");
  });
  it.each([
    "Le frigo va bien ?",
    "Les frigos sont ok ?",
    "La température de la chambre froide",
    "Chambre froide ce matin",
    "Le frigo de la cuisine hier",
    "Le frigo était à combien hier soir ?",
    "Qui a nettoyé le frigo ?",
    "Le frigo a-t-il eu un problème cette semaine ?",
    "Est-ce que le frigo est monté au-dessus de 4 cette semaine ?",
    "La chambre froide a tenu cette nuit ?",
  ])("une vraie demande garde sa réponse : %s", async (question) => {
    expect((await dire(question)).titre).not.toBe("Un appareil froid à vérifier");
  });
  it("la suite garde l'appareil, et une vitrine peut être celle de la vente", () => {
    expect(appareilDecrit("il est tiede", "temperature du frigo")?.titre).toBe("Un appareil froid à vérifier");
    expect(appareilDecrit("il est tiede", "mon chiffre d hier")).toBeNull();
    expect(appareilDecrit("les plats en vitrine se vendent bien")).toBeNull();
  });
});
