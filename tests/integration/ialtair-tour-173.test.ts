/** IA.LTAIR : tour 173, les phrases parlées. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { demandesDatees, questionsEntieres, sansHesitations, sansRecit } from "@/lib/ialtair/phrases-parlees";
import { type Avant, relireSuite } from "@/lib/ialtair/suites";
import { normaliser } from "@/lib/ialtair/texte";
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
  T = await makeTenant("ialtair-173");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

const JOUR = "2026-12-24";

describe("IA.LTAIR, tour 173 : les phrases parlées", () => {
  it("garde la date de chaque demande", async () => {
    const blocs = await poser("Dis-moi le CA d'hier et qui travaille demain");
    expect(blocs.map((b) => [b.sujet, b.portee?.split(" · ")[0]])).toEqual([
      ["ca", "mercredi 23 décembre 2026"],
      ["equipe_jour", "vendredi 25 décembre 2026"],
    ]);
    expect(demandesDatees("Le CA d'hier, les couverts d'avant-hier et le planning de demain", JOUR)).toHaveLength(3);
    expect(demandesDatees("On a fait combien hier et combien avant-hier ?", JOUR)).toEqual([
      "on a fait combien hier",
      "on a fait combien avant hier",
    ]);
    // Le premier morceau d'une suite reprend le sujet d'avant.
    expect(demandesDatees("Et la semaine dernière et qui travaille demain ?", JOUR)).toBeNull();
    expect(demandesDatees("Et la semaine dernière et qui travaille demain ?", JOUR, true)).toHaveLength(2);
  });

  it.each([
    "Compare les ventes d'hier et celles d'avant-hier",
    "Les couverts du vendredi soir et du samedi soir en novembre",
    "Ventes entre le 1er novembre et le 15 décembre",
    "Si je ferme demain et que je paie lundi",
    "Les ventes et les salaires de novembre",
    "Le CA d'hier et la trésorerie",
  ])("ne coupe pas « %s »", (q) => expect(demandesDatees(q, JOUR)).toBeNull());

  it("répond à deux questions qui se suivent, sans séparer « c'est bien ? »", async () => {
    const blocs = await poser("Qui est absent demain ? Et combien on a en banque ?");
    expect(blocs.map((b) => b.sujet)).toEqual(["absences", "tresorerie"]);
    expect(questionsEntieres("On a fait combien hier ? C'est bien ?")).toBeNull();
    expect(questionsEntieres("Combien hier ?")).toBeNull();
  });

  it("garde une consigne d'accident à côté d'une autre demande", async () => {
    const blocs = await poser("Un serveur s'est brûlé hier et qui travaille demain ?");
    expect(blocs[0]!.texte).toMatch(/15, le 18 ou le 112/);
  });

  it("retire les hésitations, mais pas un prénom", () => {
    expect(sansHesitations("Euh combien euh on a fait hier")).toBe("combien on a fait hier");
    expect(sansHesitations("Ben est en congé ?")).toBeNull();
    expect(sansHesitations("Combien hier ?")).toBeNull();
  });

  it("lit la question sans son récit", () => {
    const dit = (q: string) => sansRecit(normaliser(q));
    expect(dit("Mon cuisinier dit qu'il manque du beurre, c'est vrai ?")).toEqual({ question: "stock beurre" });
    expect(dit("Hier c'était mort, pourquoi ?")?.question).toBe("les ventes d hier sont elles bonnes");
    expect(dit("Hier on a fait 8 000 euros, c'est bien ?")).toEqual({
      question: "les ventes d hier sont elles bonnes",
      montant: "8000",
    });
    expect(dit("On a fait 8000 samedi. C'est bien ?")?.question).toBe("les ventes de samedi dernier sont elles bonnes");
    expect(dit("Mes serveurs se plaignent des horaires, montre-moi la semaine prochaine")?.question).toBe(
      "planning la semaine prochaine",
    );
  });

  it.each([
    [["C'est quoi un bon résultat pour un restaurant ?"], "Un bon résultat pour un restaurant"],
    [["Le comptable m'a envoyé un bilan avec 12 % de résultat, c'est correct ?"], "Un bon résultat pour un restaurant"],
    [["Je ne comprends pas pourquoi mon résultat est de 43 %, c'est énorme"], "Un résultat trop haut pour être vrai"],
    [["J'ai vendu pour 3000 euros ce midi avec 4 serveurs, c'est rentable ?"], "Un service est-il rentable"],
    [["Ma femme me dit que je travaille trop, elle a raison ?"], "Quand le patron travaille trop"],
    [["Qu'est-ce que tu me conseilles pour janvier ?"], "Préparer un mois à venir"],
    [["Que demande le contrôleur ?"], "Préparer la venue d'un contrôleur"],
    [["Que vérifie l'inspecteur d'hygiène ?"], "Lors d'un contrôle d'hygiène"],
    [["Je suis perdu avec mes chiffres, par quoi je commence ?"], "Par quel chiffre commencer"],
    [["Le nouveau commence lundi, j'ai tout ce qu'il faut ?"], "L'arrivée d'un nouveau salarié"],
    [["Ça fait trois jours que personne n'a fait les températures, c'est grave ?"], "Un relevé oublié"],
    [["Je paie 3 500 euros de loyer pour 40 000 euros de ventes, c'est trop ?"], "8,8 % pour le loyer"],
    [["3500 c'est combien de % de 40000 ?"], "Pourcentage"],
    [["CA d'hier", "et sans la TVA ?"], "Chiffre d'affaires"],
  ] as [string[], string][])("%j", async (questions, titre) => {
    expect((await poser(...questions))[0]!.titre).toBe(titre);
  });

  it("rend la source du chiffre donné", () => {
    const avant = {
      sujets: ["ca"],
      quand: "hier",
      unAnAvant: null,
      avantCelle: null,
      contre: null,
      produit: null,
    } as const;
    const suite = (q: string) =>
      relireSuite(normaliser(q), { ...avant, sujets: ["ca"], question: "ca d hier", derniere: "ca d hier" } as Avant);
    expect(suite("ça vient d'où ?")).toBe("d ou vient ce chiffre");
    expect(suite("tu trouves ça où ?")).toBe("d ou vient ce chiffre");
    expect(suite("t'es sûr ?")).toBe("tu es sur");
    expect(suite("et sans la TVA ?")).toBe("ca d hier");
  });

  it("garde la période quand la suite tient en un mot", async () => {
    expect((await poser("Compte rendu de novembre", "ventes"))[0]).toMatchObject({
      sujet: "ca",
      portee: expect.stringContaining("novembre 2026"),
    });
  });

  it("lit le langage des messages", () => {
    expect(normaliser("cb g fé hier")).toBe("combien j ai fait hier");
    expect(normaliser("resulta du moi dernier")).toBe("resultat du mois dernier");
    expect(reposer("non je voulais dire hier soir pas hier midi")).toBe("et hier soir");
    expect(reposer("vin")).toBe("ventes de vin");
    expect(reposer("je crois que lou a trop travaille cette semaine verifie")).toBe(
      "combien d heures lou a fait cette semaine",
    );
    expect(reposer("on a trop travaille cette semaine")).toBeNull();
  });
});
