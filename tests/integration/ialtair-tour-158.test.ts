/** IA.LTAIR : questions neuves du tour 158. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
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
  T = await makeTenant("ialtair-158");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
  await createEstablishment(T.ctx, { companyId, name: "Bistrot Gare" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 158", () => {
  it.each([
    [["Mon serveur m'a prévenu qu'il sera en retard d'une heure"], "Une personne manque aujourd'hui"],
    [
      ["Je dois donner un planning combien de jours avant ?", "et si je le change la veille ?"],
      "Prévenir l'équipe de ses horaires",
    ],
    [["La DLC du jambon est passée d'un jour", "et si c'est une DDM ?"], "DDM dépassée"],
    [["C'est quand la prochaine TVA ?", "combien je vais payer ?"], "TVA des ventes"],
    [["Quel prix pour un burger maison ?", "avec 4 euros de matière ?"], "Prix de vente au repère"],
    [["Je peux ajouter un supplément pour le service ?"], "Un supplément pour le service"],
    [["Un client conteste l'addition", "il ne veut pas payer"], "Un client refuse de payer"],
    [["Une table réserve pour 12, je demande des arrhes ?"], "Demander un acompte à un groupe"],
    [
      ["Une table réserve pour 12, je demande des arrhes ?", "ils annulent, je les garde ?"],
      "Acompte ou arrhes d'un client",
    ],
    [["On a perdu un carton de vin"], "Déclarer une perte ou une casse"],
    [["Et la TVA sur le vin ?"], "Taux de TVA"],
    [["Un salarié demande un acompte de 300 euros"], "Acompte ou avance sur salaire"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("deux adresses nommées sont comparées", async () => {
    expect((await poser("Le chiffre du café par rapport au bistrot")).portee).toMatch(/tous les établissements/);
  });

  it("un record de ventes, puis en couverts", () => {
    const suite = (derniere: string) =>
      relireSuite("et en couverts", {
        sujets: ["ventes_detail"],
        question: derniere,
        derniere,
        quand: "",
        produit: null,
      });
    expect(suite("quel jour j ai fait mon record de ventes")).toBe("quel jour j ai eu le plus de couverts cette annee");
    expect(suite("ventes par canal")).not.toBe("quel jour j ai eu le plus de couverts cette annee");
  });

  it("« perdre un client » ou « un proche » n'est pas une perte de stock", () => {
    expect(reposer("on a perdu un client")).not.toBe("noter une perte");
    expect(reposer("on a perdu deux bouteilles de vin")).toBe("noter une perte");
  });
});
