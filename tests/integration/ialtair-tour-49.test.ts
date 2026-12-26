/** IA.LTAIR : allergie sans le mot, questions du quotidien, suites d'un calcul (audit 360°, tour 49, C15-439 à 446). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { motsOublies } from "@/lib/ialtair/mots-oublies";
import type { Bloc } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { calculer, memeCalcul } from "@/lib/ialtair/savoir";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (question: string): Promise<Bloc> => {
  const r = await repondre(A.ctx, question, vue, null, NOW);
  const b = r.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour49");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour49 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("une réaction allergique dite sans le mot (C15-439)", () => {
  it.each([
    "Un client a mangé des cacahuètes et gonfle",
    "Un client gonfle après avoir mangé des noix",
    "Le client a des plaques rouges partout depuis le dessert",
    "Un enfant allergique a mangé des noisettes",
    "La cliente a la gorge qui se serre",
  ])("%s", async (q) => expect((await dire(q)).titre).toBe("Une réaction allergique"));
  it.each(["La pâte à pain ne gonfle pas", "Plaques de cuisson sales", "La cheville du serveur gonfle"])(
    "« %s » : autre chose",
    async (q) => expect((await dire(q)).titre).not.toBe("Une réaction allergique"),
  );
});

describe("le bon sujet (C15-440 à C15-445)", () => {
  it.each([
    ["Mon plongeur arrive en retard tous les jours", "Des retards ou absences qui se répètent"],
    ["Un cuisinier est souvent absent", "Des retards ou absences qui se répètent"],
    ["Le contrôle d'hygiène peut venir sans prévenir ?", "Un contrôle d'hygiène peut arriver sans prévenir"],
    ["Une cliente demande un avoir", "Rembourser un client"],
    ["Le client demande un geste commercial", "Rembourser un client"],
    ["J'ai reçu une mise en demeure", "Une mise en demeure reçue"],
    ["Mon expert comptable a besoin de quoi ?", "Ce que demande un comptable"],
    ["Est-ce que les factures de novembre sont toutes là ?", "Factures qui manquent"],
    ["Est-ce que la viande d'hier est encore bonne ?", "Un produit de la veille"],
    ["Un client veut réserver pour 20 personnes", "Un groupe à recevoir"],
    ["Je veux embaucher un plongeur, par quoi je commence ?", "Embaucher quelqu'un"],
    ["À quelle température on garde les desserts ?", "Conserver un produit"],
    ["J'ai combien de sous de côté ?", "Trésorerie"],
    ["Le midi en semaine ça tourne comment ?", "Midis de la semaine, en moyenne"],
    ["Combien j'ai dépensé en réparations cette année ?", "Charges"],
    ["Si je ferme les jours fériés je perds combien ?", "Ventes des jours fériés"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("la salle comme lieu ne donne pas la masse salariale", async () =>
    expect((await dire("La salle est trop bruyante")).titre).not.toBe("Masse salariale"));
  it("le contrat d'une personne inconnue : le nom est dit", async () =>
    expect((await dire("Le contrat de Marcel finit quand ?")).texte).toContain("Je ne trouve pas « Marcel »"));
});

describe("la suite d'un calcul et ce que l'on compte (C15-446)", () => {
  it("« et à 17 » change le prix de vente, jamais le coût", () => {
    const avant = "je vends mon burger 15 euros il me coute 4,50";
    for (const suite of ["et a 17", "et a 17 euros"]) {
      const q = memeCalcul(avant, suite)!;
      expect(calculer(q)!.texte.replace(/[\u202f\u00a0]/g, " ")).toContain("10,95 €");
    }
  });
  it("ce que la personne compte et que la réponse n'a pas", () => {
    const b = { sujet: "ca", titre: "Ventes par semaine", texte: "51 000 € en moyenne", certitude: "sure" } as Bloc;
    expect(motsOublies("combien de poubelles on sort par semaine", [b])).toEqual(["poubelles"]);
    expect(motsOublies("combien de ventes par semaine", [b])).toEqual([]);
    expect(motsOublies("combien d habitude par semaine", [b])).toEqual([]);
  });
});
