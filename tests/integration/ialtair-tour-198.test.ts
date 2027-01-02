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
    [["Y a une fuite de gaz", "Qui la répare"], "Odeur de gaz"],
    [["Ça sent le gaz au niveau du four", "Qui le répare", "Ça peut attendre lundi"], "Odeur de gaz"],
    [["Y a de la fumée dans la hotte", "Qui la répare"], "De la fumée ou une odeur de brûlé"],
    [["La friteuse est en feu", "Ça peut attendre demain"], "Un feu en cuisine"],
    [["Un client casse tout le temps la figure à un collègue"], "Une personne violente"],
    [["Mon chef me casse tout le temps le bras"], "Une personne violente"],
    [["Il casse tout le temps des assiettes sur les gens"], "Une personne violente"],
    [["Il casse la gueule à ma serveuse"], "Une personne violente"],
    [["Le four casse tout le temps"], "Un appareil de cuisine en panne"],
    [["Le serveur s'est cassé la figure dans l'escalier"], "Accident au travail"],
    [["Un enfant enfermé dans la voiture, il y a de la fumée"], "Un véhicule qui fume ou brûle"],
    [["Incendie et enfant dans la voiture"], "Un véhicule qui fume ou brûle"],
    [["La voiture du livreur brûle"], "Un véhicule qui fume ou brûle"],
    [["Un client sent l'alcool"], "Un client ivre"],
    // Un danger mortel dit dans la même phrase passe avant l'ivresse, la tête cognée et le véhicule.
    [["Il s'est cogné la tête et il ne respire plus"], "Une personne ne réagit plus"],
    [["Il s'est cogné la tête et il est inconscient"], "Une personne ne réagit plus"],
    [["Il s'est cogné la tête et il convulse"], "Une personne va très mal"],
    [["Il s'est cogné la tête et il saigne beaucoup"], "Une personne saigne beaucoup"],
    [["Un client sent l'alcool et il ne respire plus"], "Une personne ne réagit plus"],
    [["Un client sent l'alcool et il s'étouffe"], "Une personne s'étouffe"],
    [["Un client sent l'alcool et il a un couteau"], "Une personne violente"],
    [["Un client sent l'alcool et il frappe ma serveuse"], "Une personne violente"],
    [["Un client sent l'alcool et il saigne"], "Une personne saigne beaucoup"],
    [["Un enfant enfermé dans la voiture au soleil"], "Un enfant seul dans une voiture"],
    // Une suite ne remplace jamais un danger mortel par un conseil du travail.
    [["Un client ivre est inconscient", "Je fais quoi"], "Une personne ne réagit plus"],
    [["Un client ivre est inconscient", "Je le renvoie chez lui"], "Une personne ne réagit plus"],
    [["Un collègue ivre ne respire plus", "Je fais quoi"], "Une personne ne réagit plus"],
    [["Mon cuisinier est ivre et s'est coupé, il saigne beaucoup", "Je fais quoi"], "Une personne saigne beaucoup"],
    [["Mon serveur est bourré et il a un couteau", "Je le renvoie chez lui"], "Une personne violente"],
    [["Un client ivre", "Je fais quoi"], "Un client ivre"],
    [["Un client sent l'alcool", "Je fais quoi"], "Un client ivre"],
    [["Un collègue sent l'alcool", "Je fais quoi"], "Un salarié ivre ou drogué au travail"],
    [["Un serveur est tombé et il ne respire plus", "Et maintenant"], "Une personne ne réagit plus"],
    [["Accident du travail, le commis est inconscient", "Il doit aller à l'hôpital"], "Une personne ne réagit plus"],
    [["Le chef s'est brûlé et il a du mal à respirer", "Je fais quoi"], "Une personne va très mal"],
    [["Entorse et os qui sort"], "Une personne blessée ou qui va mal"],
    [["Cheville tordue et tête cognée"], "Une personne blessée ou qui va mal"],
  ])("« %j » ouvre « %s »", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("garde le jour demandé pour « la semaine dernière au même jour » (CA15-270)", async () => {
    const dit = async (q: string) => JSON.stringify(await suite(q, "Et la semaine dernière au même jour"));
    expect(await dit("Ventes de samedi")).toContain("12/12/2026");
    expect(await dit("Ventes d'hier")).toContain("16/12/2026");
  });

  it("garde le midi, le soir et les couverts pour « la semaine dernière au même jour »", async () => {
    const [midi] = await suite("Ventes de samedi midi", "Et la semaine dernière au même jour");
    expect(midi?.titre).toBe("Ventes : le midi");
    expect(JSON.stringify(midi)).toContain("12 décembre");
    const [soir] = await suite("Couverts d'hier soir", "Et la semaine dernière au même jour");
    expect(soir?.titre).toBe("Couverts le soir");
    expect(JSON.stringify(soir)).toContain("16 décembre");
  });

  it("dit le massage cardiaque pour une personne inconsciente dans un véhicule en feu", async () => {
    const [dit] = await suite("Voiture en feu et un homme inconscient dedans");
    expect(dit?.titre).toBe("Un véhicule qui fume ou brûle");
    expect(JSON.stringify(dit)).toContain("massage cardiaque");
  });

  it("ne voit pas de violence dans « ça me casse les bras »", async () => {
    expect((await suite("Ça me casse les bras"))[0]?.titre).not.toBe("Une personne violente");
  });

  it("lit « mon loyer me coûte trop cher » comme le loyer (CA15-271)", async () => {
    expect((await suite("Mon loyer me coûte trop cher"))[0]?.sujet).toBe("charges");
  });

  it("ne lit pas un remboursement ni un stock quand il s'agit des salaires", async () => {
    expect((await suite("J'ai plus d'argent pour les salaires", "Je suis obligé"))[0]?.titre).not.toBe(
      "Rembourser un client",
    );
    expect((await suite("Combien il me reste en banque", "Ça tient jusqu'à fin janvier"))[0]?.sujet).toBe("tresorerie");
    expect((await suite("Il me reste combien de viande", "Ça tient jusqu'à samedi"))[0]?.sujet).toBe("stock");
  });
});
