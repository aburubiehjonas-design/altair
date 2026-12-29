/** IA.LTAIR : questions neuves des tours 161 et 162, et la blessure criée (CA15-260). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";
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
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-161");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tours 161 et 162", () => {
  it.each([
    [["Combien coûte un extra pour une soirée ?", "et pour deux ?"], "Coût d'un extra"],
    [["Quelle température pour le frigo à boissons ?", "et pour la vitrine à desserts ?"], "Température à respecter"],
    [["Quel jour je devrais faire ma livraison de poisson ?"], "Choisir ses jours de livraison du frais"],
    [["Comment calculer le prix d'un plat ?", "et si mes ingrédients coûtent 4 euros ?"], "Prix de vente au repère"],
    [["Un stagiaire de 16 ans peut utiliser le trancheur ?"], "Un mineur et une machine dangereuse"],
    [["Mon livreur n'est pas venu", "je le remplace comment ?"], "Un fournisseur qui ne livre plus"],
    [["Comment fidéliser mes clients ?"], "Faire revenir vos clients"],
    [["On a eu un contrôle d'hygiène, ils m'ont mis B"], "Votre résultat après un contrôle d'hygiène"],
    [["J'ai fait trop de sauce tomate"], "Un produit en trop"],
    [["J'ai fait trop de sauce tomate", "je la garde combien de temps ?"], "Conserver un produit"],
    [["Un serveur mange les restes, c'est permis ?"], "L'équipe qui mange les restes"],
    [["Mon congélateur est en panne", "je garde la viande ?"], "Des surgelés qui ont fondu"],
    [["On a oublié la commande de la table 4"], "Une commande oubliée"],
    [["Un client hurle dans la salle"], "Un client mécontent"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("les hausses d'une famille de produits ne donnent pas toutes les hausses", async () => {
    // Sans produit de cette famille au catalogue, « aucune hausse » serait trompeur.
    expect((await poser("Les légumes ont augmenté ?")).texte).not.toContain("cette famille");
    await db
      .insert(schema.purchaseItems)
      .values({ organizationId: T.ctx.organizationId, name: "Tomates", unit: "kg", category: "food" });
    expect((await poser("Quels légumes ont augmenté ?")).texte).toContain("cette famille (légumes)");
    expect((await poser("Les légumes ont augmenté ?", "lesquels ?")).texte).toContain("cette famille (légumes)");
    expect((await poser("Les légumes ont baissé ?")).texte).not.toContain("hausse");
    expect((await poser("Quels prix fournisseurs ont augmenté ?")).texte).not.toContain("famille");
  });

  it("calcule un extra, des œufs et le coût d'un menu", async () => {
    const texte = async (q: string) => (await poser(q)).texte;
    expect(await texte("Combien coûte un extra payé 13 euros de l'heure pendant 6 heures ?")).toMatch(
      /78,00\s€ pour 6 h de travail, soit 85,80\s€ brut/,
    );
    expect(await texte("Combien d'œufs pour 40 omelettes ?")).toBe("Entre 80 et 120 œufs.");
    expect(await texte("Comment faire un menu à 25 euros ?")).toMatch(/^Au plus 6,82\s€ HT/);
  });

  it("garde la hausse de salaire et l'objectif à la question suivante", () => {
    const hausse = reposer("je veux augmenter mes serveurs de 5 %")!;
    expect(hausse).toBe("masse salariale du mois dernier augmentee de 5 %");
    expect(
      relireSuite("ca me coute combien par an", {
        sujets: ["personnel"],
        question: hausse,
        derniere: hausse,
        quand: "",
        produit: null,
      }),
    ).toBe(hausse);
    expect(relireApresUneRegle("je vais l atteindre", "quel est mon objectif de ce mois")).toBe(
      "est ce que je vais atteindre mon objectif",
    );
  });
});

describe("IA.LTAIR, tour 163", () => {
  it.each([
    [["Je peux licencier quelqu'un pendant sa période d'essai ?"], "Arrêter une période d'essai"],
    [["Il y a eu une coupure de courant cette nuit", "les surgelés sont encore bons ?"], "Des surgelés qui ont fondu"],
    [["Mes concurrents sont moins chers"], "Des concurrents moins chers"],
  ])("%j", async (questions, titre) => {
    expect((await poser(...questions)).titre).toBe(titre);
  });

  it("repose la question sur le bon sujet", () => {
    expect(reposer("est ce que je suis dans les temps pour la tva")).toBe("c est quand la prochaine tva");
    expect(reposer("le cafe me coute combien la tasse")).toBe("cout d une portion d un produit");
    expect(reposer("le cafe me coute combien le kilo")).toBe("prix du cafe");
    expect(reposer("combien coute une journee fermee")).toBe("ce que coute un jour de fermeture");
    expect(
      relireApresUneRegle("combien je vais faire cette annee", "mes ventes de la saint sylvestre l an dernier"),
    ).toBe("combien je vais faire le 31 decembre");
  });

  it("dit qu'une liste pour demain n'existe pas", async () => {
    const b = await poser("Qu'est-ce que je dois faire demain ?");
    expect(b.sujet).toBe("a_faire");
    expect(b.texte).toMatch(/pour demain|Rien d'urgent/);
  });
});

describe("Une personne blessée qui crie (CA15-260)", () => {
  it.each([
    "mon cuisinier hurle il s est coupe le doigt",
    "mon cuisinier s est coupe il hurle",
    "ma serveuse hurle elle est tombee",
    "le commis hurle il a la main coincee",
    "mon cuisinier crie au secours",
    "elle hurle de douleur",
  ])("%s", (texte) => expect(dangerDit(texte)?.titre).toBe("Une personne blessée ou qui va mal"));

  it("une brûlure garde ses gestes", () =>
    expect(dangerDit("mon commis crie il s est brule")?.titre).toBe("Une brûlure"));

  it.each([
    "mon serveur me hurle dessus",
    "le chef crie sur les autres",
    "le chef crie parce que le frigo est tombe en panne",
    "un serveur crie il a renverse un plateau",
  ])("%s n'est pas une blessure", (texte) =>
    expect(dangerDit(texte)?.titre).not.toBe("Une personne blessée ou qui va mal"),
  );
});
