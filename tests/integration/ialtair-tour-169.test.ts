/** IA.LTAIR : questions neuves des tours 169 à 172. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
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
  T = await makeTenant("ialtair-169");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tours 169 à 172", () => {
  it.each([
    [["Combien de jours fériés je dois payer ?"], "Jour férié travaillé"],
    [["Je veux envoyer un message à toute l'équipe"], "Prévenir toute l'équipe"],
    [["Quel est le montant de mon crédit ?"], "Emprunts"],
    [["Mes prix sont-ils plus chers qu'à côté ?"], "Des concurrents moins chers"],
    [["Est-ce que je peux avancer la paie ?"], "Payer les salaires plus tôt"],
    [["Combien de temps avant d'ouvrir je dois arriver ?"], "Arriver avant l'ouverture"],
    [["Je peux servir des œufs crus ?"], "Servir des œufs crus"],
    [["Les règles pour un salarié de nuit ?"], "Le travail de nuit"],
    [["Combien de couverts par personne en salle ?"], "Clients par serveur"],
    [["Un salarié veut travailler plus"], "Un salarié veut travailler plus"],
    [["Quand est-ce que je reçois la facture d'électricité ?"], "La date de la facture d'énergie"],
    [["Combien d'employés je peux avoir au maximum ?"], "Le nombre de salariés"],
    [["Le TPE affiche une erreur"], "Le terminal de paiement est en panne"],
    [["Est-ce que je peux faire crédit à un habitué ?"], "Un client veut payer plus tard ou en plusieurs fois"],
    [["Combien de cafés pour un kilo ?"], "Combien de cafés dans un kilo"],
    [["Il faut combien de temps pour être rentable quand on ouvre ?"], "Le temps pour devenir rentable"],
    [["Je peux prendre une photo de mon équipe pour Instagram ?"], "Publier la photo d'un salarié"],
    [["Combien de temps j'ai pour répondre à un avis ?"], "Répondre à un avis : quand"],
    [["Je veux monter mon ticket moyen à 35 euros"], "Faire monter le ticket moyen"],
    [["Qu'est-ce que je dois vérifier à la fermeture ?"], "Avant de fermer le soir"],
    [["Je suis fatigué"], "Quand c'est trop"],
    [["Un client veut ramener sa bouteille"], "Un client apporte sa bouteille"],
    [["Le plongeur a de l'eczéma aux mains"], "De l'eczéma ou des plaies aux mains"],
    [["Le plongeur s'est ouvert la main"], "Accident au travail"],
    [["C'est quoi la règle pour les allergènes ?"], "Informer sur les allergènes"],
    [["Un serveur a renversé une assiette chaude sur son bras"], "Une brûlure"],
    [["Un serveur a cassé une assiette"], "De la vaisselle cassée"],
    [["C'est quoi un avenant ?"], "Un avenant au contrat"],
    [["Combien j'économise si je coupe un poste ?"], "Ce que fait gagner un poste en moins"],
    [["Est-ce que la mairie peut fermer mon restaurant ?"], "Qui peut fermer votre restaurant"],
    [["Comment garder un vin ouvert ?"], "Garder un vin ouvert"],
    [["Un client paie avec un chèque"], "Paiement par chèque"],
    [["Mes salariés ont droit à combien de semaines de vacances ?"], "Congés payés"],
    [["Mon imprimante de cuisine ne sort plus les bons"], "La caisse ou son imprimante est en panne"],
    [["Mon salarié veut un CDI"], "Garder un salarié en CDD"],
    [["Je veux recruter un second", "quel salaire ?"], "Salaires minimum de la convention"],
    [["Quel est le plat préféré des clients ?", "je le mets en avant comment ?"], "En vendre plus"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("parle des ventes d'une heure, et non des heures de travail", async () => {
    expect((await poser("Je vends quoi à 15 heures ?")).titre).toMatch(/^Ventes par heure/);
    expect((await poser("Combien j'ai vendu à 15 heures ?")).titre).toMatch(/^Ventes par heure/);
  });

  it("garde le coût matière à la question suivante", async () => {
    expect((await poser("Comment calculer mon coût matière ?", "il est bon chez moi ?")).titre).toMatch(
      /^Coût matière/,
    );
    expect((await poser("Comment calculer mon coût matière ?", "il est bon chez moi ?")).titre).not.toMatch(
      /food cost/,
    );
  });

  it("repose la question sur le bon sujet", () => {
    expect(reposer("est ce que je peux payer les salaires")).not.toBe("payer la paie en avance");
    expect(reposer("le beurre me coute combien par mois")).toBe("achats de beurre le mois dernier");
    expect(reposer("est ce que je depense plus que l an dernier")).toBe(
      "charges de cette annee par rapport a l an dernier",
    );
  });
});
