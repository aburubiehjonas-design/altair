/** IA.LTAIR : tours 194 et 195, la suite d'une conversation. */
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
  T = await makeTenant("ialtair-194");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tours 194 et 195", () => {
  it.each([
    [["Y a un client qui veut pas payer", "Je peux garder sa carte d'identité"], "Un client refuse de payer"],
    [["Y a un client qui veut pas payer", "J'appelle la police"], "Un client refuse de payer"],
    [["J'ai un nouveau cuisinier lundi"], "L'arrivée d'un nouveau salarié"],
    [["J'ai un nouveau cuisinier lundi", "Je dois faire quoi avant"], "L'arrivée d'un nouveau salarié"],
    [["Ma terrasse me coûte combien", "Je dois la déclarer à la mairie"], "Installer une terrasse"],
    [["Je veux changer ma carte pour le printemps", "J'enlève quoi"], "Produits les moins vendus"],
    [["Je veux changer ma carte pour le printemps", "J'enlève quoi", "Et je rajoute quoi"], "Remplacer un plat"],
    [
      ["J'ai oublié de déclarer une embauche", "Je risque quoi", "Je peux le faire maintenant"],
      "Un salarié sans contrat ou non déclaré",
    ],
    [["Le lait est périmé d'hier", "Je peux le cuire", "Et les yaourts"], "DLC dépassée"],
    [["Combien coûte un couvert", "Et je le vends combien"], "Couverts et ticket moyen"],
    [["Combien d'heures j'ai planifiées cette semaine", "J'enlève qui"], "Heures de travail"],
    [["Est-ce que janvier va être bon"], "Prévision du chiffre d'affaires"],
    [["Qu'est-ce qui cloche aujourd'hui", "Le plus urgent", "C'est fait et après"], "À faire"],
    [["Mon food cost a grimpé", "Je redescends comment"], "Pistes de rentabilité"],
    [["Combien me coûte mon chef par an", "Et si je l'augmente de 200 euros"], "Coût d'une augmentation"],
    [
      ["Combien me coûte mon chef par an", "Et si je l'augmente de 200 euros", "Il vaut mieux une prime"],
      "Une prime ou une augmentation",
    ],
    [["Quels sont mes trois plus gros fournisseurs", "Je dépends trop du premier"], "Changer de fournisseur"],
    [["Quels sont mes trois plus gros fournisseurs", "J'en cherche un autre comment"], "Changer de fournisseur"],
    [["Les desserts ça marche pas"], "Ventes : desserts"],
    [["Les desserts ça marche pas", "Je fais quoi"], "En vendre plus"],
    [["La plonge est en panne", "Je lave comment"], "La vaisselle sans machine"],
    [["Combien j'ai de salariés", "Combien en CDI", "Et les apprentis"], "Effectif"],
    [["Mes congés à valider", "Je peux refuser"], "Une demande de congé"],
    [["Il fait 35 degrés en cuisine", "Ils peuvent arrêter le travail"], "Le droit de retrait"],
    [
      ["J'ai un anniversaire de 25 personnes dimanche", "Je prends combien par personne"],
      "Le prix d'un menu de groupe",
    ],
    [
      ["Mon caissier s'est trompé de 50 euros", "Je peux lui retirer sur son salaire", "Je corrige comment"],
      "Corriger une erreur de caisse",
    ],
  ])("%j : %s", async (questions, titre) => {
    expect((await suite(...questions))[0]?.titre).toBe(titre);
  });

  it("« et si on enlève le loyer » garde le mois, et non la journée en cours", async () => {
    const [b] = await suite("Est-ce que je gagne de l'argent en ce moment", "Et si on enlève le loyer");
    expect(b?.sujet).toBe("resultat");
    expect(b?.portee).toContain("du 1er au 23 décembre 2026");
  });

  it("« c'est trop par rapport au chiffre » après les heures garde la semaine et parle du personnel", async () => {
    const [b] = await suite("Combien d'heures j'ai planifiées cette semaine", "C'est trop par rapport au chiffre");
    expect(b?.sujet).toBe("personnel");
    expect(b?.portee).toContain("du 21 au 23 décembre 2026");
  });

  it("« qui peut venir » garde le lendemain", async () => {
    const [b] = await suite("On est combien à travailler demain soir", "Qui peut venir");
    expect(b?.portee).toContain("vendredi 25 décembre 2026");
  });

  it("« je prévois combien de monde en salle » parle des clients de janvier, et non de l'équipe", async () => {
    const [b] = await suite("Est-ce que janvier va être bon", "Je prévois combien de monde en salle");
    expect(b?.sujet).toBe("reservations");
    expect(b?.portee).toContain("janvier 2027");
  });
});
