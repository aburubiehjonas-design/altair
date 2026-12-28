/** IA.LTAIR : questions neuves des tours 156 et 157. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { motsDePeriode } from "@/lib/services/steering/ialtair-periodes";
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
  T = await makeTenant("ialtair-156");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Table Test" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 157", () => {
  it.each([
    [["Un apprenti de 16 ans peut finir à 23 heures ?", "et à 17 ans ?"], "Travail d'un mineur le soir"],
    [["Je change d'adresse, je préviens qui ?"], "Le restaurant change d'adresse"],
    [["Comment je change un horaire déjà publié ?"], "Faire le planning de la semaine"],
    [["Je peux imprimer le planning ?"], "Imprimer le planning"],
    [["planning en pdf"], "Imprimer le planning"],
    [["Le wifi du restaurant est en panne, la caisse marche quand même ?"], "Plus d'internet"],
    [["j'ai plus de connexion internet"], "Plus d'internet"],
    [["Mon lave-vaisselle ne chauffe plus", "je peux servir quand même ?"], "Servir sans lave-vaisselle"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("une augmentation, puis « par an ? » : douze mois", async () => {
    expect((await poser("Mon chef veut une augmentation de 200 euros", "ça me coûte combien par an ?")).texte).toMatch(
      /^Sur un an : 2\s400,00\s€ brut/,
    );
  });

  it("ce qui est attendu est à venir", async () => {
    expect((await poser("Combien de couverts j'attends le 31 ?")).portee).toContain("31 décembre 2026");
    expect((await poser("Le chiffre du 14 juillet dernier", "c'était quel jour de la semaine ?")).portee).toContain(
      "mardi 14 juillet 2026",
    );
  });

  it("réécrit les suites et les questions", () => {
    expect(reposer("je peux embaucher quelqu un en janvier")).toBe("je peux embaucher quelqu un");
    expect(reposer("il me faut combien de clients par jour pour m en sortir")).toBe(
      "combien de couverts par jour pour etre rentable",
    );
    expect(relireApresUneRegle("je perds combien par an", "je veux fermer le lundi")).toBe("ca des lundis cette annee");
    // Un loyer qui monte n'est pas un salaire.
    expect(relireApresUneRegle("par an", "mon loyer augmente de 200 euros")).toBe("200 x 12");
    const vin = (quand: string) =>
      relireSuite("et par rapport a l an dernier", {
        sujets: ["ca"],
        question: "ventes de vin",
        derniere: "ventes de vin",
        quand,
        produit: "vin",
      });
    expect(vin("ce mois ci")).toBe("ventes de vin ce mois ci par rapport a l an dernier");
    expect(vin("cette annee")).not.toBe("ventes de vin cette annee par rapport a l an dernier");
  });
});

describe("IA.LTAIR, tour 156", () => {
  it.each([
    [["un client a glissé un billet dans l'addition"], "Partager les pourboires"],
    [["Un client a glissé un pourboire sur la carte"], "Partager les pourboires"],
    [["un client a glissé sur le sol"], "Un client blessé"],
    [["un client a glissé dans l'escalier"], "Un client blessé"],
    [["Un salarié travaille sans contrat", "je risque quoi ?"], "Les peines pour travail dissimulé"],
    [["Je peux garder un salarié en CDD deux ans ?"], "Durée d'un CDD"],
    [
      ["Combien d'heures par semaine pour un temps plein ?", "et les heures en plus, je les paie combien ?"],
      "Heures supplémentaires",
    ],
    [["Je peux interdire les chiens ?", "même un chien guide ?"], "Un chien au restaurant"],
    [["Quand est-ce que je touche l'argent des tickets restaurant ?"], "L'argent des titres-restaurant"],
    [["Je peux faire signer un contrat sur tablette ?"], "Faire signer un contrat ou un document"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("« et samedi ? » reste dans la semaine dont on parlait", async () => {
    for (const [semaine, jour] of [
      ["Les réservations de la semaine prochaine", "samedi 2 janvier 2027"],
      ["CA d'il y a deux semaines", "samedi 12 décembre 2026"],
      ["CA de la semaine dernière", "samedi 19 décembre 2026"],
    ] as const)
      expect((await poser(semaine, "et le samedi seulement ?")).portee ?? "").toContain(jour);
  });

  it("« il y a deux semaines » est une période, même en lettres", () => {
    expect(motsDePeriode("ca d'il y a deux semaines", "2026-12-24")).toBe("d il y a deux semaines");
    expect(motsDePeriode("les deux restaurants", "2026-12-24")).toBe("");
  });

  it("réécrit les questions sur l'activité", () => {
    expect(reposer("quelle est la meilleure periode pour faire des travaux")).toBe(
      "quelle a ete ma pire semaine cette annee",
    );
    expect(reposer("la semaine la plus calme de l annee")).toBe("quelle a ete ma pire semaine cette annee");
    expect(reposer("combien de repas je sers par jour")).toBe("couverts par jour en moyenne");
  });

  it("arrêter la livraison, puis « je perds combien ? » : les ventes en livraison", async () => {
    expect((await poser("Je veux arrêter la livraison", "je perds combien ?")).titre).not.toMatch(/[Rr]ésultat/);
  });
});
