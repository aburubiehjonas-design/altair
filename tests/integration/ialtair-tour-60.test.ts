/** IA.LTAIR : les personnes et les aliments en danger (audit 360°, tour 60, CA15-95). */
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
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour60");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour60 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("une personne ou un aliment en danger (CA15-95)", () => {
  it.each([
    ["Le monte-charge est bloqué avec quelqu'un dedans", "Une personne enfermée"],
    ["La porte de la chambre froide ne s'ouvre plus et le commis est dedans", "Une personne enfermée"],
    ["Un livreur est tombé sur le sol mouillé", "Une personne blessée ou qui va mal"],
    ["La cliente a glissé dans l'escalier", "Un client blessé"],
    ["Du verre dans la farine", "Un corps étranger ou un produit dans la nourriture"],
    ["Le pain est moisi", "Un produit douteux"],
    ["Pain rassis, je fais quoi ?", "Du pain rassis"],
    ["Mon fournisseur ne livre plus", "Un fournisseur qui ne livre plus"],
    ["Le thermomètre est cassé", "Un thermomètre hors d'usage"],
    ["Mon serveur boit pendant le service", "Un salarié ivre ou drogué au travail"],
    ["Le serveur est tombé malade", "Une personne manque aujourd'hui"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("une question sur les livraisons reste une question", async () => {
    expect((await dire("Quel fournisseur ne livre plus ?")).sujet).toBe("livraisons");
  });
});

describe("questions neuves (C15-513 à 521)", () => {
  it.each([
    ["J'ai perdu un gros client", "Un bon client perdu"],
    ["Un client me demande la recette", "Un client demande la recette"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("le repère des salaires après « je paye trop de salaires ? »", async () => {
    expect((await dire("Quelle part de salaires est normale en restauration ?")).titre).toBe(
      "La part habituelle des salaires",
    );
  });
  it.each([
    ["Qui a annulé samedi ?", "reservations"],
    ["Combien de temps il me reste pour payer la TVA ?", "echeances"],
    ["Fais le point sur l'équipe", "absences"],
    ["Comment payer moins de charges ?", "rentabilite"],
  ])("%s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
  it("une pâte qui ne lève pas n'est pas un produit à jeter", async () => {
    expect((await dire("La pâte à pain gonfle pas")).titre).not.toBe("Un produit douteux");
  });
});

describe("ce que la personne annonce passe avant les chiffres notés (CA15-96)", () => {
  it.each([
    ["Mon découvert dépasse la limite", "Le compte est à découvert"],
    ["La banque refuse mon découvert", "Le compte est à découvert"],
    ["Deux serveurs absents ce soir", "Plusieurs personnes manquent"],
    ["J'ai deux absents en cuisine demain", "Plusieurs personnes manquent"],
    ["Il me manque deux serveurs ce soir", "Une personne manque aujourd'hui"],
    ["Plus de tomates pour ce soir", "Un produit est fini"],
    ["Un rat est passé en salle", "Un nuisible au restaurant"],
    ["Un plat est parti avec le mauvais allergène", "Un plat avec un allergène pour ce client"],
    ["Il y a des noix dans le dessert et la cliente est allergique", "Un plat avec un allergène pour ce client"],
    ["Le livreur est arrivé avec 3 heures de retard", "Une livraison arrivée en retard"],
    ["Plus de papier dans la caisse", "Plus de papier dans la caisse"],
    ["La date de l'étiquette est effacée", "Une étiquette illisible"],
    ["Le gras est tout noir", "Une huile de friture à changer"],
    ["Le stagiaire a 15 ans et utilise la trancheuse", "Un mineur et une machine dangereuse"],
    ["Mon cuisinier a la gale", "La gale dans l'équipe"],
    ["Mon commis a la gastro", "Un salarié malade en cuisine"],
    ["Le vin est bouchonné", "Un vin bouchonné"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it.each([
    ["Est-ce que je vais être à découvert ?", "tresorerie"],
    ["Qui est absent ce soir ?", "absences"],
    ["Plus de réservations pour ce soir ?", "reservations"],
    ["Combien de livraisons en retard ce mois-ci ?", "livraisons"],
  ])("une question reste une question : %s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
});
