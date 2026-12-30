/** IA.LTAIR : tours 196 et 197, la suite d'une conversation. */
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
  T = await makeTenant("ialtair-196");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tours 196 et 197", () => {
  it.each([
    [["Une dame est allergique aux arachides", "On lui sert quoi"], "Un client allergique"],
    [["Un allergique aux noix ce soir", "Je fais attention à quoi"], "Un client allergique"],
    [["Un allergique aux noix ce soir", "Et si il fait une réaction"], "Une réaction allergique"],
    [["Le gaz sent bizarre en cuisine", "Je sors tout le monde"], "Odeur de gaz"],
    [["Le gaz sent bizarre en cuisine", "Quand est-ce qu'on peut rentrer"], "Odeur de gaz"],
    [["J'ai reçu une facture que je comprends pas"], "Contester une facture"],
    [["J'ai reçu une facture que je comprends pas", "Je dois la payer quand même"], "Contester une facture"],
    [["J'ai plus de tomates", "Je remplace par quoi"], "Remplacer un produit qui manque"],
    [["J'ai plus de tomates", "Qui peut me livrer aujourd'hui"], "Un produit est fini"],
    [["Est-ce que je peux me payer ce mois-ci", "Et si je prends plus"], "Votre rémunération"],
    [["La commission d'hygiène passe demain"], "Lors d'un contrôle d'hygiène"],
    [["La commission d'hygiène passe demain", "Le personnel doit savoir quoi"], "Lors d'un contrôle d'hygiène"],
    [["Quel est le salaire minimum d'un cuisinier", "Et avec de l'expérience"], "Salaires minimum de la convention"],
    [["Quel est le salaire minimum d'un cuisinier", "Et les repas c'est en plus"], "Les repas de l'équipe"],
    [["Mon stock vaut combien", "J'en ai trop"], "Écouler un stock trop gros"],
    [["Mon stock vaut combien", "J'en ai trop", "Je fais une promo"], "Lancer une promotion"],
    [["Qui a oublié de pointer hier", "Ça change sa paie"], "Un pointage oublié"],
    [["Je veux augmenter mon chiffre de 10 %", "C'est faisable"], "Vendre plus"],
    [["J'ai deux salariés qui se disputent", "Et si ça va plus loin"], "Deux salariés se sont battus"],
    [["Y a des souris dans la réserve", "Je dois fermer", "J'appelle qui"], "Un nuisible au restaurant"],
    [["Faut que je déclare quoi ce mois-ci", "Et si je suis en retard"], "Payer l'URSSAF en retard"],
    [["Je veux vendre le restaurant", "Il vaut combien", "Par où je commence"], "Vendre votre restaurant"],
    [["Tu peux m'envoyer le résumé par mail", "Et tous les lundis"], "Je ne fais aucune action à votre place"],
    [["Combien de temps les gens restent à table"], "Surface et durée des repas"],
    [["Mon loyer il pèse trop lourd", "Je peux le renégocier"], "Négocier le loyer"],
    [["J'ai un salarié qui veut une augmentation", "Et si je refuse"], "Un salarié demande une augmentation"],
    [["J'ai un salarié qui veut une augmentation", "Ça me coûterait combien en vrai"], "Coût d'une augmentation"],
    [["Le lave-vaisselle a rendu l'âme", "Un neuf ça vaut combien"], "Prix d'un appareil"],
    [["Je dois embaucher pour l'été", "À partir de quand je cherche"], "Embaucher pour la saison"],
    [["J'ai commandé trop de poisson", "Je peux le congeler", "Et le vendre comme frais"], "Servir un produit surgelé"],
    [["Combien il me reste après avoir payé tout le monde", "Ça suffit pour janvier"], "Trésorerie"],
    [
      ["Combien je paie d'électricité", "Ça augmente", "Comment je fais pour en consommer moins"],
      "Baisser la note d'énergie",
    ],
    [["La serveuse est tombée dans la réserve"], "Une personne blessée ou qui va mal"],
    [["Ma serveuse est tombée dans la cave"], "Une personne blessée ou qui va mal"],
    [["Le serveur est tombé dans la cuisine"], "Accident au travail"],
    [["Le serveur est tombé amoureux"], "Je n'ai pas compris"],
    [["Il est tombé d'accord avec moi"], "Je n'ai pas compris"],
    [["Deux serveurs se disputent", "Ça va"], "Un conflit dans l'équipe"],
    [["J'ai commandé trop de viande", "Je peux la congeler", "Et la vendre fraîche"], "Servir un produit surgelé"],
    [["J'ai fait combien aujourd'hui", "Ça m'a fait perdre combien"], "Je n'ai pas compris"],
  ])("« %j » ouvre « %s »", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("ne donne jamais un chiffre sûr quand la suite ne dit pas de quoi elle parle", async () => {
    for (const q of ["Ça m'a fait perdre combien", "Et ça joue sur quoi"])
      expect((await suite("Combien de fois j'ai été en rupture ce mois", q))[0], q).not.toMatchObject({
        sujet: "ca",
        certitude: "sure",
      });
  });

  it("lit « la semaine dernière au même jour » comme un seul jour", async () => {
    expect(
      JSON.stringify(await suite("J'ai fait combien aujourd'hui", "Et la semaine dernière au même jour")),
    ).toContain("17/12/2026");
  });
});
