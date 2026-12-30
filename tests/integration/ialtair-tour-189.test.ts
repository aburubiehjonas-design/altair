/** IA.LTAIR : tour 189, des questions dites à voix haute ou écrites comme elles se prononcent. */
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
const poser = (q: string) => suite(q);

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-189");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tour 189", () => {
  it.each([
    ["Faut que je déclare le nouveau avant quand", "DPAE"],
    ["J'ai un gars qui veut partir, je fais quoi", "Un salarié veut partir"],
    ["Ma friteuse vient de lâcher en plein service", "Un appareil de cuisine en panne"],
    ["Le lave-vaisselle il lave plus", "Un appareil de cuisine en panne"],
    ["On a plus de pain il est 20 heures", "Un produit est fini"],
    ["Je sais pas quoi mettre à la carte pour janvier", "Choisir le plat du jour"],
    ["G pa recu ma comande", "Une livraison qui n'arrive pas"],
    ["Le fournisseur de viande il a pa livrer", "Une livraison qui n'arrive pas"],
    ["Fau til declarer les pour boires", "Impôt sur les pourboires"],
    ["Commen je declare un accidan", "Accident du travail"],
    ["J'ai besoin d'une promo pour les jours creux", "Remplir un jour calme"],
    ["Il se passe quoi si je paie les salaires en retard", "Payer les salaires en retard"],
    ["Je peux faire bosser un serveur 12 heures d'affilée", "Durée maximale par jour"],
    ["Mon chef il veut 300 balles de plus", "Une augmentation demandée"],
    ["Le cuisto est malade il fait koi", "Une personne manque aujourd'hui"],
    ["Ces quoi la marge brut", "Marge brute"],
    ["Ça fait combien 18 pour cent de 4500", "Pourcentage"],
    ["Prix du kilo de saumont", "Prix d'un produit"],
    ["On me demande une facture au nom d'une société", "Donner une note ou une facture"],
    ["Le salair dun cuisiné", "Quel salaire proposer"],
    ["Conbien je doit au fournisseur", "Factures à payer"],
    ["C'est quand que je dois payer la TVA déjà", "Prochaines dates : TVA"],
  ])("« %s » : %s", async (question, titre) => {
    expect((await poser(question))[0]?.titre).toBe(titre);
  });

  it("« et le dimanche d'avant ? » après un samedi est un dimanche", async () => {
    const [b] = await suite("Le CA de samedi", "Ouais et le dimanche d'avant alors");
    expect(b?.portee).toContain("dimanche 13 décembre 2026");
  });

  it("« le meilleur jour ? » après une semaine reste dans cette semaine", async () => {
    const [b] = await suite("La semaine dernière ça a donné quoi", "Le meilleur jour c'était lequel");
    expect(b?.portee).toContain("du 14 au 20 décembre 2026");
  });

  it("« c'est un bon samedi ? » ne parle pas de livraison", async () => {
    const [b] = await suite("Le CA de samedi", "C'est un bon samedi ?");
    expect(b?.sujet).toBe("ca");
    expect(b?.portee).toContain("samedi 19 décembre 2026");
  });

  it("« c'est complet ? » garde le jour des réservations", async () => {
    const [b] = await suite("Combien de résas samedi soir", "C'est complet ou pas");
    expect(b?.portee).toContain("samedi 26 décembre 2026");
  });
});
