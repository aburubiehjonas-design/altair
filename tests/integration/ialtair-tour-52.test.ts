/** IA.LTAIR : cuisson vue à l'œil, produits périmés, suites sur une charge ou une semaine (audit 360°, tour 52, C15-461 à 467, CA15-82). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { motsOublies } from "@/lib/ialtair/mots-oublies";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const AUJOURDHUI = "2026-12-24";
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let cafe: string;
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
  A = await makeTenant("Tour52");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour52 SAS" })).id;
  cafe = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("une viande pas assez cuite (CA15-82)", () => {
  it.each([
    ["Le poulet est rosé, je peux le servir ?", "Une viande pas assez cuite"],
    ["Le porc est encore rose au milieu", "Une viande pas assez cuite"],
    ["Le poulet n'est pas assez cuit", "Une viande pas assez cuite"],
    ["La viande est rouge à cœur, je la sers ?", "Une viande encore rouge"],
    ["Le steak haché est rouge à l'intérieur", "Une viande encore rouge"],
    ["Un client veut son steak bleu", "Servir une viande bleue ou saignante"],
    ["Le magret est rosé", "Servir une viande bleue ou saignante"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("ne confond pas avec le vin rosé", async () => {
    expect((await dire("Combien je vends de vin rosé ?")).sujet).toBe("ca");
  });
});

describe("un produit périmé se jette, quel que soit le délai (C15-461)", () => {
  it.each([
    "La date du jambon est dépassée de 2 jours, je peux le servir ?",
    "Le jambon est périmé depuis hier",
    "Le lait est périmé depuis 3 jours",
  ])("%s", async (question) => {
    expect((await dire(question)).titre).toBe("DLC dépassée");
  });
  it.each(["Quels produits sont périmés ?", "Ma carte d'identité est périmée", "La DDM est dépassée, c'est grave ?"])(
    "autre sujet : %s",
    async (question) => {
      expect((await dire(question)).titre).not.toBe("DLC dépassée");
    },
  );
});

describe("le bon sujet (C15-462)", () => {
  it.each([
    ["Qui m'a livré en retard ?", "livraisons"],
    ["Qui est arrivé en retard ?", "retards"],
    ["Combien de réservations pour le nouvel an ?", "reservations"],
    ["Quelqu'un a annulé pour ce soir ?", "reservations"],
    ["Quel mois je vais avoir du mal en trésorerie ?", "tresorerie"],
    ["Quel plat je vends jamais ?", "meilleures_ventes"],
    ["Prépare ma commande de la semaine", "stock"],
    ["Mes stocks de vin valent combien ?", "stock"],
  ])("%s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
  it("prend le 31 décembre pour le nouvel an", async () => {
    expect((await dire("Combien de réservations pour le nouvel an ?")).portee).toMatch(/31 décembre 2026/);
  });
});

describe("les conseils du métier (C15-463)", () => {
  it.each([
    ["J'ai une réclamation d'un client allergique", "La plainte d'un client allergique"],
    ["Le four affiche une erreur", "Un appareil qui affiche une erreur"],
    ["Le contrôleur a mis une amende", "Une amende ou un procès-verbal reçu"],
    ["Ma banque a refusé un prélèvement", "Un paiement refusé par la banque"],
    ["La livraison de légumes est incomplète", "Il manque des produits dans une livraison"],
    ["Yanis peut faire 12 heures demain ?", "Durée maximale par jour"],
    ["Combien d'heures un salarié peut faire dans une journée ?", "Durée maximale par jour"],
    ["Quel temps passe-t-on à table ?", "Rotation des tables"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
});

describe("les suites (C15-464)", () => {
  const suite = (texte: string, question: string, sujet: string) =>
    relireSuite(texte, { sujets: [sujet], question, quand: "", contre: null } as never);
  it("garde la charge quand on demande « par jour »", () => {
    expect(suite("par jour ca fait combien", "les charges fixes c est combien", "charges")).toBe(
      "charges fixes par jour",
    );
    expect(suite("et par jour", "les charges de novembre", "charges")).toBe("les charges de novembre par jour");
  });
  it("change le numéro de la semaine", () => {
    expect(suite("et la 49", "ventes de la semaine 50", "ca")).toBe("ventes de la semaine 49");
    expect(suite("et la 49", "ventes de novembre", "ca")).toBeNull();
  });
});

describe("un appareil numéroté absent de la réponse est signalé (C15-465)", () => {
  it("frigo 2", () => {
    const b: Bloc = {
      sujet: "haccp",
      titre: "Températures : frigo",
      portee: null,
      texte: "Frigo cuisine : 3,0 °C.",
      certitude: "sure",
    };
    expect(motsOublies("le frigo 2 est ok", [b])).toContain("frigo 2");
    expect(motsOublies("le frigo est ok", [b])).toEqual([]);
  });
});

describe("un jour de fermeture, puis son coût (C15-467)", () => {
  it.each(["Ça me coûterait combien ?", "Je perds combien ?"])("%s", async (suite) => {
    const b = await dire("Est-ce que je peux fermer le lundi ?", suite);
    expect(b.sujet).toBe("ventes_detail");
  });
});

describe("une charge seule, par jour (C15-466)", () => {
  it("répartit le poste demandé sur les jours du mois", async () => {
    await createExpense(A.ctx, {
      establishmentId: cafe,
      category: "rent",
      label: "Charge fictive",
      amountHt: "3000",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
    const texte = (await dire("Mon loyer par jour en novembre")).texte.replace(/[\u202f\u00a0]/g, " ");
    expect(texte).toContain("100,00 € HT par jour");
  });
});
