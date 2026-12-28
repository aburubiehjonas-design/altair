/** IA.LTAIR : questions neuves du tour 156. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { reposer } from "@/lib/ialtair/tournures";
import { PACKS, viewOf } from "@/lib/modules/packs";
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
});
afterAll(() => pool.end());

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
      expect((await poser(semaine, "et le samedi seulement ?")).portee).toContain(jour);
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
