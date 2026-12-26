/** IA.LTAIR : vœux, grossesse, équipe et suites après une règle (audit 360°, tour 56, C15-484 à 493). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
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
  A = await makeTenant("Tour56");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour56 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("la bonne règle (C15-484 à 487)", () => {
  it.each([
    ["Une cliente enceinte peut manger quoi ?", "Une cliente enceinte à table"],
    ["Le pain est rassis, je peux l'utiliser ?", "Du pain rassis"],
    ["Mon four affiche E12", "Un appareil qui affiche une erreur"],
    ["La crème a dépassé sa date de la veille", "DLC dépassée"],
    ["Le client dit que son plat est froid", "Un plat servi froid"],
    ["Le livreur est en retard, je fais quoi ?", "Un livreur en retard"],
    ["Comment fidéliser mon équipe ?", "Garder et motiver son équipe"],
    ["Quand est-ce que je dois refaire le DUERP ?", "Le document unique des risques (DUERP)"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it.each([
    ["Bonne année", "politesse"],
    ["Qui a annulé pour demain ?", "reservations"],
    ["Qui a annulé un ticket hier ?", "incompris"],
    ["Le gaz par rapport à l'an dernier", "charges"],
    ["Joyeux Noël", "politesse"],
    ["Le chiffre de l'année", "ca"],
    ["Quel fournisseur est souvent en retard ?", "livraisons"],
    ["Combien on a mis de côté cette année ?", "resultat"],
    ["Tu connais les horaires de pointe ?", "ventes_detail"],
    ["Combien de clients viennent le lundi ?", "couverts"],
    ["Quel serveur fait le plus d'heures en décembre ?", "absences"],
  ])("%s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
  it("une salariée enceinte n'est pas une cliente", async () => {
    expect((await dire("Ma serveuse est enceinte, elle peut travailler ?")).titre).not.toMatch(/cliente/);
  });
});

describe("le froid, suite (CA15-86)", () => {
  it.each([
    ["Mon congel est descendu qu'à -8", /−8 °C, c'est hors limite/, "sure"],
    ["Les frigos sont à 10 tous les deux", /10 °C, c'est hors limite/, "sure"],
    ["Le poisson est arrivé à 7", /^Si vous parlez de 7 °C : .*trop chaud/, "partielle"],
  ])("%s", async (question, texte, certitude) => {
    const r = await dire(question);
    expect(r.texte).toMatch(texte);
    expect(r.certitude).toBe(certitude);
  });
  it("le salaire moyen garde son mois", async () => {
    const r = await dire("Salaire moyen en novembre");
    expect([r.titre, r.portee]).toEqual(["Coût d'une heure de travail", expect.stringMatching(/novembre/)]);
  });
  it("une facture en retard n'est pas un moyen de paiement", async () => {
    expect((await dire("La date limite de paiement est dépassée")).sujet).not.toBe("paiements");
  });
});

describe("la conversation après une règle (C15-488)", () => {
  it.each([
    [
      "depuis 3 heures",
      "j ai une panne d electricite les frigos sont coupes",
      "panne de courant les frigos sont coupes",
    ],
    ["est ce que le mien est bon", "c est quoi un ratio matiere correct", "mon cout matiere"],
    ["depuis 3 heures", "combien d heures a fait yanis", null],
  ])("%s", (texte, derniere, attendu) => {
    expect(relireApresUneRegle(texte, derniere)).toBe(attendu);
  });
});

describe("la suite garde sa date et son sujet (C15-489, C15-490)", () => {
  const suite = (texte: string, sujet: string, question: string, quand = "") =>
    relireSuite(texte, { sujets: [sujet], question, quand, contre: null } as never);
  it.each([
    ["compare a l an dernier", "ca", "chiffre du 14 juillet", "chiffre du 14 juillet par rapport a l an dernier"],
    ["sur un an", "charges", "le gaz a augmente de combien", "energie sur un an par rapport a l an dernier"],
    ["hors taxe", "ca", "chiffre du trimestre", "chiffre du trimestre"],
    ["qui sert", "reservations", "combien de personnes ce soir", "qui travaille aujourd hui"],
  ])("%s", (texte, sujet, question, attendu) => {
    expect(suite(texte, sujet, question)).toBe(attendu);
  });
});
