/** IA.LTAIR : questions neuves du tour 164. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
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
  T = await makeTenant("ialtair-164");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 164", () => {
  it.each([
    [
      ["Je veux passer mes serveurs à 39 heures", "ça change quoi sur la paie ?"],
      "Passer de 35 à 39 heures sur la paie",
    ],
    [["Je peux réutiliser l'huile de friture combien de fois ?"], "Réutiliser l'huile de friture"],
    [["Mon fournisseur a augmenté le beurre de 12 %", "je change mes prix ?"], "Quand changer ses prix"],
    [["Mon apprenti n'est pas venu à l'école"], "Un apprenti absent au CFA"],
    [["Je peux prendre un salarié pour une seule soirée ?"], "Prendre un extra"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("repose la question sur le bon sujet", () => {
    expect(reposer("le dessert de la carte qui ne part pas")).toBe("dessert le moins vendu");
    expect(reposer("donne moi le chiffre de chaque restaurant")).toBe("ca par restaurant");
    expect(reposer("combien je depense en serveurs")).toBe("masse salariale des serveurs");
    const besoin = reposer("j ai besoin de 10000 euros pour des travaux")!;
    expect(besoin).toBe("est ce que je peux depenser 10000 €");
    expect(relireApresUneRegle("je les ai", besoin)).toBe(besoin);
  });

  it("garde le jour et le produit à la question suivante", () => {
    const suite = (texte: string, sujet: "ventes_detail" | "meilleures_ventes", derniere: string) =>
      relireSuite(texte, { sujets: [sujet], question: derniere, derniere, quand: "hier", produit: null });
    expect(suite("a quelle heure c etait le plus calme", "ventes_detail", "mes ventes par heure hier")).toBe(
      "a quelle heure c etait le plus calme hier",
    );
    expect(suite("combien il a rapporte", "meilleures_ventes", "mon meilleur produit hier")).toBe(
      "mon meilleur produit hier",
    );
  });
});
