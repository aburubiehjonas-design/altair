/** IA.LTAIR : tours 198 et 199, la suite d'une conversation. */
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

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-198");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tours 198 et 199", () => {
  it.each([
    [["La serveuse est tombée dans la réserve"], "Une personne blessée ou qui va mal"],
    [["Ma serveuse est tombée dans la cave"], "Une personne blessée ou qui va mal"],
    [["Le serveur est tombé dans la cuisine"], "Accident au travail"],
    [["Le serveur est tombé amoureux"], "Je n'ai pas compris"],
    [["Il est tombé d'accord avec moi"], "Je n'ai pas compris"],
    [["Deux serveurs se disputent", "Ça va"], "Un conflit dans l'équipe"],
    [["J'ai commandé trop de viande", "Je peux la congeler", "Et la vendre fraîche"], "Servir un produit surgelé"],
    [["J'ai fait combien aujourd'hui", "Ça m'a fait perdre combien"], "Je n'ai pas compris"],
    [["On a eu combien de réservations annulées", "Je peux demander un acompte"], "Demander un acompte à un groupe"],
    [["Mon fournisseur de viande a augmenté", "Ou je change"], "Changer de fournisseur"],
    [["Combien d'heures sup ce mois-ci", "Je peux les donner en repos"], "Heures supplémentaires : payer ou récupérer"],
    [["Le congélateur s'est arrêté cette nuit", "Je garde quoi"], "Un appareil froid en panne"],
    [["Le congélateur s'est arrêté cette nuit", "Et les glaces"], "Un appareil froid en panne"],
    [["J'ai une réunion avec la banque demain", "Ils vont me demander quoi"], "Le dossier pour un prêt"],
    [["J'ai trouvé un ticket de caisse annulé bizarre"], "Annulations en caisse"],
    [["J'ai trouvé un ticket de caisse annulé bizarre", "Qui l'a fait"], "Qui a fait l'opération"],
    [["Mon commis s'est ouvert le doigt", "Je remplis quoi comme papier"], "Accident au travail"],
    [["Les verres cassent tout le temps"], "Pertes et gaspillage"],
    [["Un client casse tout"], "Une personne violente"],
    [["Je veux passer à 35 couverts le midi"], "Remplir un service calme"],
    [["Je veux passer à 35 couverts le midi", "Comment j'y arrive"], "Remplir un service calme"],
    [["Est-ce que je travaille à perte le lundi"], "Ventes par jour de la semaine"],
  ])("« %j » ouvre « %s »", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });
});
