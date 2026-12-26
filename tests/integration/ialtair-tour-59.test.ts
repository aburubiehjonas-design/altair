/** IA.LTAIR : problèmes annoncés, suite, et questions neuves (audit 360°, tour 59, C15-504 à 512, CA15-93 et 94). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour59");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour59 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("un problème annoncé, suite (CA15-93, CA15-94)", () => {
  it.each([
    ["Mon salarié travaille sans contrat", "Un salarié sans contrat ou non déclaré"],
    ["Le plongeur n'a pas signé son contrat", "Un salarié sans contrat ou non déclaré"],
    ["Le camion de livraison était à 12 degrés", "Une livraison arrivée trop chaude"],
    ["Le livreur a oublié la viande", "Il manque des produits dans une livraison"],
    ["Il manque du beurre", "Un produit est fini"],
    ["Le plat contient des arachides et le client est allergique", "Un plat avec un allergène pour ce client"],
    ["Le détecteur de fumée ne marche pas", "Un équipement incendie en panne"],
    ["La caisse est en panne", "La caisse ou son imprimante est en panne"],
    ["Le personnel n'a pas de gants", "Il manque des protections pour l'équipe"],
    ["Mes salaires ne sont pas payés", "Des salaires pas encore payés"],
    ["L'URSSAF me réclame de l'argent", "Un organisme vous réclame de l'argent"],
    ["Le client a payé avec un faux billet", "Un faux billet"],
    ["Le produit vaisselle est tombé dans la soupe", "Un corps étranger ou un produit dans la nourriture"],
    ["Un verre s'est cassé dans le bac à glaçons", "Un corps étranger ou un produit dans la nourriture"],
    ["Les légumes ont de la moisissure", "Un produit douteux"],
    ["L'eau du robinet est marron", "Plus d'eau au restaurant"],
    ["J'ai vu une mouche dans la salle", "Un nuisible au restaurant"],
    ["Il me manque un serveur ce soir", "Une personne manque aujourd'hui"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it.each([
    ["Quels contrats ne sont pas signés ?", "equipe_jour"],
    ["Combien de salariés sans contrat ?", "equipe_jour"],
    ["Mon plat contient quels allergènes ?", "allergenes"],
  ])("une demande reste une demande : %s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
});

describe("questions neuves (C15-504 à 512)", () => {
  it.each([
    ["J'ai un contrôle demain, je prépare quoi ?", "Lors d'un contrôle d'hygiène"],
    ["Est-ce que je peux ouvrir une terrasse ?", "Installer une terrasse"],
    ["Mon food cost est trop haut, je fais quoi ?", "Faire baisser le coût des marchandises"],
    ["Combien valait mon stock le mois dernier ?", "La valeur du stock avant"],
    ["Quelle est la marge de mon tartare ?", "Marge : tartare"],
    ["Comment faire un avoir ?", "Un avoir"],
    ["On ouvre le lundi de Pâques ?", "Ouvrir un jour férié"],
    ["Quel est le nom de mon comptable ?", "Vos contacts utiles"],
    ["J'ai embauché quelqu'un aujourd'hui", "Une personne vient d'être embauchée"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("la liste de courses parle du stock", async () => {
    expect((await dire("Fais-moi la liste de courses")).sujet).toBe("stock");
  });
  it("la suite garde sa question", () => {
    const avant = (question: string, sujet: string, quand = "") =>
      ({ sujets: [sujet], question, derniere: question, quand }) as never;
    expect(
      relireSuite("par rapport a l annee derniere", avant("mieux que la semaine derniere", "ca", "cette semaine")),
    ).toBe("chiffre d affaires cette semaine par rapport a l an dernier");
    expect(relireSuite("ca rapporte combien par an", avant("si j augmente mes prix de 3 %", "ca"))).toBe(
      "si j augmente mes prix de 3 %",
    );
    expect(relireSuite("le mois dernier", avant("combien vaut mon stock", "stock"))).toBe(
      "combien valait mon stock le mois dernier",
    );
  });
});
