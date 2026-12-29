/** IA.LTAIR : tour 174, les dangers et les coups durs d'un service. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { dangerEtDemande } from "@/lib/ialtair/phrases-parlees";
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
  return r.blocs;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-174");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

const titres = async (...q: string[]) => (await poser(...q)).map((b) => b.titre);

describe("IA.LTAIR, tour 174 : dangers et coups durs", () => {
  it.each(["Le resto brûle", "le restaurant brûle ?", "ça brûle en cuisine", "La réserve est en train de brûler"])(
    "%s : un incendie",
    async (q) => expect(await titres(q)).toEqual(["Un feu en cuisine"]),
  );

  it.each(["mon resto brûle du cash", "la lampe de la salle brûle", "le burger est brûlé"])(
    "%s : pas un incendie",
    async (q) => expect(await titres(q)).not.toContain("Un feu en cuisine"),
  );

  it("dit le danger, puis le chiffre demandé à côté", async () => {
    for (const [q, titre] of [
      ["le resto brûle et combien on a fait hier", "Un feu en cuisine"],
      ["je me suis coupé hier et combien on a fait hier", "Une coupure"],
      ["je me suis coupé, et le CA d'hier", "Une coupure"],
    ] as const) {
      const blocs = await poser(q);
      expect(blocs.map((b) => b.sujet)).toEqual(["definition", "ca"]);
      expect(blocs[0]!.titre).toBe(titre);
    }
    expect(dangerEtDemande("Le CA d'hier et qui travaille demain")).toBeNull();
  });

  it.each([
    [["ma langue brûle après avoir goûté le plat"], "Une réaction allergique"],
    [["on vient de nous cambrioler"], "Un vol au restaurant"],
    [["ça chauffe trop en cuisine"], "Chaleur en cuisine"],
    [["la sauce pique trop"], "Un plat raté en cuisine"],
    [["Le feu est parti du four", "et pour l'assurance ?"], "L'assurance après un feu"],
    [["Le feu est parti du four", "on peut rouvrir quand ?"], "Rouvrir après un feu"],
    [["Mon chef vient de claquer la porte en plein service"], "Quelqu'un part en plein service"],
    [
      ["Mon chef vient de claquer la porte en plein service", "je le paie quand même ?"],
      "Payer quelqu'un parti en plein service",
    ],
    [["La caisse est en panne en plein service", "et les tickets ?"], "Les tickets après une panne de caisse"],
    [["Le lave-vaisselle est mort à 19 h", "je sers dans quoi ?"], "Servir sans lave-vaisselle"],
    [["Livraison annulée ce matin, plus de poisson"], "Remplacer un plat qui manque"],
    [["On n'a plus de pain", "je mets quoi à la place ?"], "Remplacer un plat qui manque"],
    [["Un critique gastronomique est dans la salle"], "Un critique ou un journaliste à table"],
    [["La terrasse s'est envolée avec le vent"], "Du vent sur la terrasse"],
    [["On attend l'huissier demain"], "La visite d'un commissaire de justice"],
    [["Le propriétaire veut récupérer le local"], "Le propriétaire veut reprendre le local"],
    [["Il neige, personne ne va venir ce soir"], "Un soir où personne ne va venir"],
    [["Grève des transports demain", "combien vont manquer ?"], "L'équipe un jour de grève des transports"],
    [["Internet est coupé", "la carte bancaire marche encore ?"], "La carte bancaire sans internet"],
    [["Une cliente a perdu son sac"], "Un client ne retrouve pas ses affaires"],
    [["Un client a oublié son téléphone"], "Un objet oublié"],
    [["Un enfant court partout en salle"], "Des enfants agités en salle"],
  ] as [string[], string][])("%j", async (questions, titre) => {
    expect((await poser(...questions))[0]!.titre).toBe(titre);
  });

  it("compare deux jours au lieu de lire le dernier", () => {
    expect(reposer("ca hier et avant hier lequel est le meilleur")).toBe("compare hier et avant hier");
    expect(reposer("le chef est parti en vacances")).toBeNull();
  });
});
