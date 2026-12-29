/** IA.LTAIR : questions neuves des tours 165 à 168. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireApresUneRegle } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";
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
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-165");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tours 165 à 168", () => {
  it.each([
    ["Karim gueule parce qu'il s'est brûlé", "Une brûlure"],
    ["il s'est coupé et il m'insulte", "Une personne blessée ou qui va mal"],
    ["mon plongeur m'insulte il s'est ouvert la main", "Une personne blessée ou qui va mal"],
    ["Un serveur m'a insulté", "Un salarié vous insulte"],
    ["Un client gueule parce que son plat est froid", "Un plat servi froid"],
  ])("%s : la blessure avant la colère", async (question, titre) => {
    expect((await poser(question)).titre).toBe(titre);
  });

  it.each([
    [["On a oublié la table 12"], "Une commande oubliée"],
    [["Je peux refuser un groupe de 30 ?"], "Refuser un groupe"],
    [["Je veux faire un menu enfant à quel prix ?"], "Le prix d'un menu enfant"],
    [["Je peux donner les invendus à mes salariés ?"], "Donner les invendus à l'équipe"],
    [["Mon commis a 17 ans, il peut finir à quelle heure ?", "et le dimanche ?"], "Un mineur le dimanche"],
    [["Un apprenti peut travailler le dimanche ?"], "Un apprenti le dimanche"],
    [["Combien de repas je sers par serveur ?"], "Clients par serveur"],
    [["Un client dit que le vin est mauvais"], "Un client n'aime pas son vin"],
    [["Une bouteille de vin est bouchonnée"], "Un vin bouchonné"],
    [["Mon four chauffe trop"], "Un four qui chauffe trop ou pas assez"],
    [["Le four est en panne"], "Un appareil de cuisine en panne"],
    [["On est complet ce soir, je refuse des gens"], "Refuser du monde un soir complet"],
    [["Le livreur n'a pas livré les tomates"], "Il manque des produits dans une livraison"],
    [["Le livreur n'a pas livré les tomates", "je les remplace par quoi ?"], "Un produit manque en plein service"],
    [["Comment faire patienter les clients ?"], "Faire patienter les clients"],
    [["Est-ce que je peux ouvrir plus tard ce soir ?"], "Ouvrir plus tard ou fermer plus tôt"],
    [["Un salarié me doit de l'argent"], "Un salarié vous doit de l'argent"],
    [
      ["Un client est malade après avoir mangé chez nous", "il me demande de l'argent"],
      "Un client malade vous demande de l'argent",
    ],
    [["Donne-moi trois idées pour gagner plus", "la première, je fais comment ?"], "Appliquer une piste"],
    [["Quelle est la durée du travail maximum par jour ?", "et par semaine ?"], "Durée maximale par semaine"],
    [["Mon congélo ne marche plus", "je peux garder le poisson ?"], "Des surgelés qui ont fondu"],
    [["Combien de temps il faut pour préparer 50 couverts ?"], "Le temps de mise en place"],
    [["Le lait est ouvert depuis trois jours"], "Conserver un produit"],
    [["Combien de factures fournisseurs en retard ?"], "Factures à payer"],
    [["Mon expert-comptable me demande quoi pour le bilan ?"], "Préparer le bilan avec votre comptable"],
    [["Mes salariés se plaignent du planning"], "L'équipe se plaint du planning"],
    [["J'ai besoin de vacances, qui me remplace ?"], "Préparer votre absence"],
    [["Je perds de l'argent sur quel produit ?"], "Rentabilité des plats"],
    [["Comment je réponds à un client mécontent ?", "il veut être remboursé"], "Rembourser un client"],
    [
      ["Quel est le salaire minimum en restauration ?", "et pour un cuisinier confirmé ?"],
      "Salaires minimum de la convention",
    ],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it.each([
    "Le chef gueule parce que la machine s'est cassée",
    "Karim s'énerve il a mal dormi",
    "Le chef crie, les assiettes sont tombées",
  ])("%s : pas une urgence", async (question) => {
    expect((await poser(question)).titre).not.toBe("Une personne blessée ou qui va mal");
  });

  it.each([
    "Karim gueule, le four est cassé et il s'est coupé",
    "Karim crie il a la main coincée dans la machine",
    "Le chef hurle, une assiette est tombée sur son pied et il saigne",
    "Lou pleure, elle a mal au dos",
  ])("%s : les gestes de secours", async (question) => {
    expect((await poser(question)).titre).toMatch(/blessée|coupure|hémorragie|saigne|prise dans/i);
  });

  it("ne dit pas sûre une règle que sa source ne donne pas (CA15-262)", async () => {
    const b = await poser("Mon commis a 17 ans, il peut finir à quelle heure ?", "et le dimanche ?");
    expect(b.certitude).toBe("partielle");
    expect(b.texte).toMatch(/pas de règle propre au dimanche/);
  });

  it("repose la question sur le bon sujet", () => {
    expect(reposer("mon meilleur serveur veut partir je fais quoi pour le garder")).toBe("retenir mes bons serveurs");
    expect(reposer("il y a eu des problemes hier")).toBe("problemes hier");
    expect(reposer("on est complet ce soir")).not.toBe("refuser du monde quand on est complet");
    expect(reposer("mes stocks sont trop hauts")).toBe("stock qui dort");
  });

  it("garde le mois, le salaire et le service à la question suivante", () => {
    expect(relireApresUneRegle("et le mois dernier", "lequel de mes restaurants gagne le plus")).toBe(
      "quel restaurant gagne le plus le mois dernier",
    );
    expect(relireApresUneRegle("et a 2800", "combien coute un cuisinier a 2500 euros brut")).toBe(
      "combien coute un cuisinier a 2800 euros brut",
    );
    expect(relireApresUneRegle("et de cafes", "j ai vendu combien de desserts hier soir")).toBe(
      "cafes vendus hier soir",
    );
    expect(relireApresUneRegle("a mi temps", "je veux embaucher un plongeur ca coute combien par mois")).toBe(
      "cout d un plongeur a mi temps",
    );
    expect(relireApresUneRegle("et a mi temps", "ca coute combien un serveur a 1800 euros brut")).toBeNull();
    const midi = "est ce que j ai plus de clients le midi ou le soir";
    expect(relireApresUneRegle("combien de plus", midi)).toBe(midi);
  });
});
