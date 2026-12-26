/** IA.LTAIR : tournures de tous les jours, rangement et suites (audit 360°, tour 58, C15-494 à 499, CA15-88 et 89). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { relireTournure } from "@/lib/ialtair/tournures";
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
  A = await makeTenant("Tour58");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour58 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("la bonne règle (C15-494 à 496, CA15-88)", () => {
  it.each([
    ["Le fournisseur a livré moins que prévu", "Il manque des produits dans une livraison"],
    ["Est-ce que je peux me payer ce mois-ci ?", "Votre rémunération"],
    ["La carte bleue ne marche plus", "Le terminal de paiement est en panne"],
    ["La caisse et la banque ne tombent pas pareil", "La caisse et la banque ne donnent pas le même montant"],
    ["Il me faut 8000 euros vite", "Trouver de l'argent rapidement"],
    ["Que mettre en haut du frigo ?", "Ranger une chambre froide"],
    ["Il y a un anniversaire ce soir ?", "Un anniversaire en salle"],
    ["L'anniversaire de Yanis", "Anniversaires"],
    ["J'ai reçu un mauvais avis, je réponds quoi ?", "Répondre à un avis client"],
    ["Mon chef part en vacances, je fais comment ?", "Remplacer une personne absente"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
});

describe("un appareil froid, suite (CA15-89)", () => {
  it.each(["Le frigo bip", "La vitrine à desserts est coupée depuis hier", "Les glaces sont toutes molles"])(
    "%s",
    async (question) => {
      expect((await dire(question)).titre).toBe("Un appareil froid à vérifier");
    },
  );
  it.each(["Les glaces se vendent bien ?", "La glace du client a fondu sur la terrasse"])(
    "pas une panne : %s",
    async (question) => {
      expect((await dire(question)).titre).not.toBe("Un appareil froid à vérifier");
    },
  );
});

describe("les tournures (C15-497, C15-498)", () => {
  it.each([
    ["quelle est ma meilleure heure", "a quelle heure j ai le plus de monde"],
    ["mes meilleures heures en novembre", "a quelle heure j ai le plus de monde en novembre"],
    ["mon loyer augmente de 5 % ca change quoi", "si mon loyer augmente de 5 %"],
    ["ma plus grosse depense sans compter les salaires", "ma plus grosse depense hors salaires"],
    ["la chambre froide est a combien", "temperature du chambre froide"],
    ["le stock du congelateur", "mon stock"],
    ["mon loyer de novembre", "mon loyer de novembre"],
    ["reservations du premier janvier", "reservations du 1er janvier"],
    ["faut il que j ouvre le premier janvier", "je dois ouvrir le 1er janvier"],
    ["il me faut combien de personnes en salle samedi soir", "combien de personnes il me faut samedi soir"],
    ["mes clients depensent plus qu avant", "ticket moyen par rapport au mois dernier"],
    ["est ce que je paye trop de loyer", "loyer en part du ca"],
    ["le comptable me demande les charges de novembre", "les charges de novembre"],
  ])("%s", (dit, lu) => {
    expect(relireTournure(dit)).toBe(lu);
  });
});

describe("la suite garde son sujet (C15-499)", () => {
  const avant = (question: string, sujet: string) =>
    ({ sujets: [sujet], question, derniere: question, quand: "", contre: null, produit: null }) as never;
  it.each([
    ["ca me couterait combien", "je peux embaucher un extra pour samedi", "planning_propose", "combien coute un extra"],
    ["c est trop", "combien d heures yanis a fait", "personnel", "combien d heures maximum par semaine"],
    ["ca me couterait combien", "mon chiffre d hier", "ca", null],
    ["et cette annee", "semaine de noel l an dernier", "ca", "semaine de noel cette annee"],
    ["et cette annee", "mon chiffre l an dernier", "ca", null],
  ])("%s", (texte, question, sujet, attendu) => {
    expect(relireSuite(texte, avant(question, sujet))).toBe(attendu);
  });
});
