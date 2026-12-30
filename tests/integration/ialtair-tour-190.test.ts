/** IA.LTAIR : tour 190, des questions dites à voix haute ou écrites comme elles se prononcent. */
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
  T = await makeTenant("ialtair-190");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tour 190", () => {
  it.each([
    ["Mon plongeur il arrive jamais à l'heure", "Des retards ou absences qui se répètent"],
    ["Le mec de l'hygiène il passe quand en général", "Un contrôle d'hygiène n'est pas annoncé"],
    ["Une dame dit qu'elle a été malade après avoir mangé chez nous", "Un client a été malade"],
    ["J'ai cassé la machine à café on fait comment", "Un appareil de cuisine en panne"],
    ["Le comptable il veut quoi à la fin du mois", "Ce que demande un comptable"],
    ["Le vin rouge ça se vend ou pas", "Ventes : vin rouge"],
    ["Combien il me coûte Karim par mois en vrai", "Salaire d'une personne"],
    ["Faut que je paie quoi cette semaine", "Factures à payer"],
    ["Jai pas compri la marge", "Marge brute"],
    ["Fournisseur le plu cher", "Comparer les fournisseurs"],
    ["Combien de temp je garde une sauce", "Conserver un produit"],
    ["Kel sont mes meilleur vente", "Produits les plus vendus"],
    ["Qui est abscent demain", "Absences"],
    ["J'ai reçu un mail bizarre qui demande mon RIB", "Un message suspect"],
    ["Le patron d'à côté il fait des happy hours j'ai le droit moi", "Faire un happy hour"],
    ["Y'a des trucs à signer en ce moment", "Documents à signer"],
    ["Le mec du gaz il vient quand", "Vérification des installations de gaz"],
    ["Trouve-moi un truc pour gagner plus sans virer personne", "Pistes de rentabilité"],
    ["Le café il me coûte combien la tasse", "Le coût d'une tasse ou d'une portion"],
    ["Mon chef il veut 300 balles de plus", "Une augmentation demandée"],
  ])("« %s » : %s", async (question, titre) => {
    expect((await poser(question))[0]?.titre).toBe(titre);
  });

  it.each([
    [["Un client a été malade", "Je lui réponds quoi"], "Répondre à un client malade"],
    [["Combien de couverts on a fait à midi", "Et hier midi"], "Couverts le midi"],
    [["J'ai embauché quelqu'un hier j'ai rien déclaré", "Je risque combien"], "Les peines pour travail dissimulé"],
    [["Je veux passer mon CDD en CDI", "Faut faire quoi comme papier"], "Garder un salarié en CDD"],
    [
      ["Combien de fois faut changer l'huile de la friteuse", "Et comment je sais si elle est morte"],
      "Une huile de friture à changer",
    ],
    [["Les titres resto on est obligé de les prendre", "Et le dimanche"], "Accepter les titres-restaurant"],
    [["Y'a un salarié qui a pas pointé hier", "C'est qui"], "Pointages manquants"],
  ])("%j : %s", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("un salarié « toujours à l'heure » n'a pas de retards répétés", async () => {
    expect((await poser("Mon serveur est toujours à l'heure"))[0]?.titre).not.toContain("retards");
  });

  it.each([
    ["comment dégraisser la hotte", "Cocher le nettoyage du jour"],
    ["La banque m'appelle pour me demander mes codes", "Un message suspect"],
    ["J'ai reçu un mail du comptable qui demande le RIB", "Un message qui demande votre RIB"],
    ["Le fournisseur demande le RIB par mail", "Un message qui demande votre RIB"],
    ["La tablette me demande un mot de passe au téléphone", "Votre mot de passe"],
  ])("relecture, « %s » : %s", async (question, titre) => {
    expect((await poser(question))[0]?.titre).toBe(titre);
  });

  it("happy hour : les boissons sans alcool à prix réduit sont obligatoires, et ce n'est pas un choix", async () => {
    const b = (await poser("Sans baisser les softs c'est autorisé un happy hour"))[0]!;
    expect(b.texte).toContain("C'est obligatoire");
    expect(b.texte).toContain("L3323-1");
  });

  it("« le meilleur jour ? » après un compte rendu de semaine reste dans cette semaine", async () => {
    expect((await suite("La semaine dernière", "Le meilleur jour ?"))[0]?.portee).toContain(
      "du 14 au 20 décembre 2026",
    );
  });

  it.each([
    "Un client appelle et demande le code du wifi",
    "Un client demande mon numéro de téléphone et un code promo",
  ])("« %s » n'est pas une arnaque", async (question) => {
    expect((await poser(question))[0]?.titre).not.toBe("Un message suspect");
  });

  it("« contrôle manuel » ne veut pas dire « annuel »", async () => {
    expect((await poser("Le contrôle manuel des températures"))[0]?.portee ?? "").not.toContain("1er janvier");
  });
});
