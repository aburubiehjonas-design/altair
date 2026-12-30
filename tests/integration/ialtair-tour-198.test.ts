/** IA.LTAIR : tours 198 à 200, la suite d'une conversation. */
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

describe("IA.LTAIR, tours 198 à 200", () => {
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
    [["Un collègue sent l'alcool"], "Un salarié ivre ou drogué au travail"],
    [["Un collègue sent l'alcool", "Je le renvoie chez lui"], "Renvoyer chez lui un salarié ivre"],
    [["Un client veut son argent, le plat était froid", "Je suis obligé"], "Rembourser un client"],
    [["La hotte fait un bruit d'avion", "Ça peut attendre lundi"], "La hotte fait du bruit ou aspire mal"],
    [["La hotte fait un bruit d'avion", "Qui la répare"], "Qui appeler pour une panne"],
    [["Le stagiaire arrive demain"], "Accueillir un stagiaire"],
    [["Le stagiaire arrive demain", "Je le paie"], "Payer un stagiaire"],
    [["J'ai pas reçu ma commande de pain"], "Une livraison qui n'arrive pas"],
    [["J'ai pas reçu ma commande de pain", "Je paie quand même"], "Payer une livraison incomplète"],
    [
      ["Y a eu un contrôle hygiène ce matin et ils ont mis une remarque", "J'ai combien de temps pour corriger"],
      "Après un contrôle d'hygiène",
    ],
    [["J'ai oublié de faire les températures ce matin", "Je risque une amende"], "Un relevé oublié"],
    [["On me propose Uber Eats", "Ils prennent combien"], "Commission des plateformes"],
    [["On me propose Uber Eats", "Ils prennent combien", "Ça vaut le coup"], "Se lancer dans la livraison"],
    [["Les gens commandent plus de dessert", "Pourquoi", "Je fais quoi pour en vendre"], "En vendre plus"],
  ])("« %j » ouvre « %s »", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("ne lit pas un remboursement ni un stock quand il s'agit des salaires", async () => {
    expect((await suite("J'ai plus d'argent pour les salaires", "Je suis obligé"))[0]?.titre).not.toBe(
      "Rembourser un client",
    );
    expect((await suite("Combien il me reste en banque", "Ça tient jusqu'à fin janvier"))[0]?.sujet).toBe("tresorerie");
    expect((await suite("Il me reste combien de viande", "Ça tient jusqu'à samedi"))[0]?.sujet).toBe("stock");
  });
});
