/** IA.LTAIR : conseils du métier, suites sur les avis et chiffres non connus (audit 360°, tour 51, C15-455 à 460). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { motsOublies } from "@/lib/ialtair/mots-oublies";
import { ventesParServeur } from "@/lib/ialtair/precision";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const AUJOURDHUI = "2026-12-24";
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre dans la même conversation ; rend la dernière réponse. */
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date(`${AUJOURDHUI}T11:00:00Z`));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour51");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour51 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("les conseils du métier (C15-455)", () => {
  it.each([
    ["Comment je fais une promo ?", "Lancer une promotion"],
    ["J'ai une rupture de saumon, je mets quoi à la place ?", "Remplacer un produit qui manque"],
    ["Quels clients viennent le plus souvent ?", "Vos clients les plus fidèles"],
    ["Combien de temps les clients attendent ?", "L'attente des clients"],
    ["J'ai oublié de pointer hier", "Un pointage oublié"],
    ["Le fournisseur veut être payé d'avance", "Un fournisseur veut être payé d'avance"],
    ["Comment réduire le gaspillage ?", "Réduire le gaspillage"],
    ["J'ai un groupe de 40 samedi, que prévoir ?", "Un groupe à recevoir"],
    ["Un groupe de 20 veut venir samedi", "Un groupe à recevoir"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("garde les chiffres quand ils sont demandés", async () => {
    expect((await dire("Combien de clients fidèles ?")).sujet).toBe("clients");
    expect((await dire("Il y a des gros groupes ce week-end ?")).sujet).toBe("reservations");
    expect((await dire("Combien j'ai jeté ce mois-ci ?")).titre).not.toBe("Réduire le gaspillage");
  });
});

describe("les offerts de la caisse (C15-456)", () => {
  it.each([
    "Combien d'argent on perd avec les gratuits ?",
    "Combien de cafés j'ai offerts ?",
    "Combien on offre par mois ?",
    "Les produits offerts",
  ])("%s", async (question) => {
    expect((await dire(question)).titre).toMatch(/offerts/i);
  });
  it("ne prend pas une livraison gratuite pour un offert", async () => {
    expect((await dire("Ma livraison est gratuite ?")).titre).not.toMatch(/offerts/i);
  });
});

describe("ce qu'ALTAIR ne sait pas est dit (C15-457)", () => {
  it.each(["le plongeur est rentable", "est ce que le plongeur est rentable", "ce que rapporte un serveur"])(
    "%s",
    (question) => {
      expect(ventesParServeur(question)).toBe(true);
    },
  );
  it("laisse les produits et les jours à leurs chiffres", () => {
    for (const q of ["le burger est rentable", "le dimanche est rentable", "combien rapporte la terrasse"])
      expect(ventesParServeur(q)).toBe(false);
  });
  it.each(["Qui a fait le plus de fermetures ?", "Qui ferme le plus souvent ?", "Combien de fermetures a fait Lou ?"])(
    "%s",
    async (question) => {
      const b = await dire(question);
      expect(b.titre).toBe("Ouvertures et fermetures par personne");
      expect(b.certitude).toBe("absente");
    },
  );
  it("lit encore qui finit en dernier un jour précis", async () => {
    expect((await dire("Qui finit en dernier ce soir ?")).sujet).toBe("equipe_jour");
  });
});

describe("les avis et leur suite (C15-458)", () => {
  it("n'ajoute pas les livraisons", async () => {
    const r = await repondre(
      A.ctx,
      "Un avis négatif est arrivé cette semaine ?",
      vue,
      null,
      new Date(`${AUJOURDHUI}T11:00:00Z`),
    );
    expect(r.blocs.map((b) => b.sujet)).toEqual(["avis"]);
  });
  it("lit le dernier avis, même plus ancien que la semaine demandée", async () => {
    const b = await dire("Un avis négatif est arrivé cette semaine ?", "Que dit-il ?");
    expect(b.sujet).toBe("avis");
    expect(b.texte).not.toMatch(/cette période|cette semaine/);
  });
});

describe("le planning (C15-459)", () => {
  it.each(["Imprime le planning", "Imprime-moi le planning de la semaine"])("%s", async (question) => {
    expect((await dire(question)).titre).toBe("Imprimer le planning");
  });
  it("lit les shifts sans personne et l'ouverture d'un jour", async () => {
    expect((await dire("Y a-t-il des shifts sans personne la semaine prochaine ?")).sujet).toBe("planning_propose");
    expect((await dire("Qui peut faire l'ouverture samedi ?")).sujet).toBe("equipe_jour");
  });
  it("donne la pause due et non les heures d'une personne", async () => {
    expect((await dire("Un serveur peut travailler combien d'heures d'affilée ?")).texte).toMatch(/pause/i);
  });
});

describe("les mots non lus (C15-460)", () => {
  it("signale une boucherie absente de la réponse, pas une machine à café", () => {
    const lire = (q: string) =>
      motsOublies(q, [
        { sujet: "hausses", titre: "Hausses de prix fournisseurs", texte: "Aucune hausse.", certitude: "sure" } as Bloc,
      ]);
    expect(lire("la boucherie a augmente ses prix")).toContain("boucherie");
    expect(lire("je peux acheter une machine a cafe")).not.toContain("cafe");
  });
});
