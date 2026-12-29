/** IA.LTAIR : tour 176, accidents, coupures et objets perdus. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { dangerDit } from "@/lib/ialtair/urgences";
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
  T = await makeTenant("ialtair-176");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 176", () => {
  it.each([
    [["coupure de courant, combien de temps garder la viande"], "Coupure de courant et produits froids"],
    [["Où couper le courant ?"], "Coupures de gaz et d'électricité"],
    [["un client est tombé dans l'escalier et il veut être remboursé"], "Un client blessé : qui paie ?"],
    [["une cliente a glissé et veut être remboursée"], "Un client blessé : qui paie ?"],
    [["un client est tombé dans l'escalier"], "Un client blessé"],
    [["Un client a cassé sa dent sur mon plat", "c'est mon assurance qui paie ?"], "Un client blessé : qui paie ?"],
    [["Une serveuse est tombée dans l'escalier", "je déclare quoi ?"], "Accident au travail"],
    [["Coupure de gaz ce midi", "je fais quoi à manger ?"], "Un service sans gaz"],
    [["Le manteau d'un client a disparu", "il faut que je rembourse ?"], "Un manteau qui a disparu"],
    [["Un pigeon est entré dans la salle"], "Un oiseau dans la salle"],
    [["La hotte ne souffle plus"], "La hotte aspire mal"],
    [["Un client a oublié de payer"], "Un client part sans payer"],
    [["Un serveur s'est fait insulter"], "Une personne violente"],
  ] as [string[], string][])("%j", async (questions, titre) => {
    expect((await poser(...questions))[0]!.titre).toBe(titre);
  });

  it("ne lit une image que si la phrase parle de ventes", async () => {
    expect((await poser("quel plat cartonne, on est en feu"))[0]!.titre).not.toBe("Un feu en cuisine");
    for (const q of ["on est en feu", "la salle est en feu", "quel plat cartonne, on est en feu il y a des flammes"])
      expect(dangerDit(normaliser(q))?.titre).toBe("Un feu en cuisine");
  });
});
