/** IA.LTAIR : fin de contrat avec un avenant prévu, date du jour et questions neuves (audit 360°, tour 46, C15-418 à 424). */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { calendrierDemande } from "@/lib/ialtair/calendrier";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
let suite: Contexte | null = null;
const dire = async (question: string, avant: Contexte | null = null): Promise<Bloc> => {
  const r = await repondre(A.ctx, question, vue, avant, NOW);
  suite = r.contexte;
  const b = r.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour46");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour46 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  const C = schema.employeeContracts;
  // Yanis : CDI, avenant sans fin dès février. Maël : CDD, avenant qui le prolonge jusqu'en juin. Camille : CDD simple.
  for (const [firstName, kind, fin, finSuite] of [
    ["Yanis", "cdi", null, null],
    ["Maël", "cdd", "2027-03-31", "2027-06-30"],
    ["Camille", "cdd", "2027-01-15", undefined],
  ] as const) {
    const { id } = await createEmployee(A.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: {
        kind,
        startDate: "2026-06-01",
        ...(fin ? { endDate: fin, cddReason: "accroissement" } : {}),
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    if (finSuite === undefined) continue;
    const [avant] = await db.select().from(C).where(eq(C.employeeId, id));
    await db.update(C).set({ endDate: "2027-01-31", endReason: "avenant" }).where(eq(C.id, avant!.id));
    const { id: _id, createdAt: _c, updatedAt: _u, ...memes } = avant!;
    await db.insert(C).values({ ...memes, amendsId: avant!.id, startDate: "2027-02-01", endDate: finSuite });
  }
});
afterAll(async () => {
  await pool.end();
});

describe("un avenant prévu ne met pas fin au contrat (C15-418)", () => {
  it("un CDI qui continue n'a pas de date de fin", async () => {
    const b = await dire("Quand finit le contrat de Yanis ?");
    expect(b.texte).toMatch(/n'a pas de date de fin\. Un avenant est déjà prévu à partir du 01\/02\/2027/);
    expect((await dire("Quel est le contrat de Yanis ?")).texte).toContain("sans date de fin");
  });
  it("un CDD prolongé finit à la date de l'avenant", async () => {
    expect((await dire("Quand finit le contrat de Maël ?")).texte).toContain("se termine le 30/06/2027");
  });
  it("la liste de janvier ne compte que les vraies fins", async () => {
    const b = await dire("Quels contrats se terminent en janvier ?");
    expect(b.tableau!.lignes.map((l) => l[1])).toEqual(["15/01/2027"]);
  });
});

describe("la date du jour (C15-419)", () => {
  it.each(["On est quel jour ?", "Quel jour on est ?", "On est le combien ?"])("%s", async (q) =>
    expect((await dire(q)).texte).toBe("Nous sommes le jeudi 24 décembre 2026."),
  );
  it("les jours avant la fin du mois et de l'année", () => {
    expect(calendrierDemande("il reste combien de jours pour finir le mois", "2026-12-24")!.texte).toMatch(
      /^Il reste 7 jours/,
    );
    expect(calendrierDemande("il y a combien de jours avant la fin de l annee", "2026-12-30")!.texte).toMatch(
      /^Il reste 1 jour /,
    );
    expect(calendrierDemande("il reste combien de jours pour finir le mois", "2026-12-31")!.texte).toMatch(/dernier/);
    expect(calendrierDemande("on est quel jour", "2027-01-01")!.texte).toContain("vendredi 1er janvier 2027");
    expect(calendrierDemande("quel jour on fait le plus", "2026-12-24")).toBeNull();
  });
});

describe("questions du quotidien (C15-420 à 423)", () => {
  it.each([
    ["Le livreur a apporté du poisson tiède, je l'accepte ?", "Livraison trop chaude", /refusez/],
    ["Les glaces sont arrivées fondues", "Livraison trop chaude", /surgelé/],
    ["Je peux servir de l'alcool à un client ivre ?", "Un client ivre", /interdit/],
    ["Mon serveur est ivre", "Un salarié ivre ou drogué au travail", /conduire/],
    ["Un client réclame un titre-restaurant pour l'alcool", "Titres-restaurant et alcool", /nourriture/],
    ["Qu'est-ce qu'on fait des huiles usagées ?", "Huiles de friture usagées", /collecteur/],
    ["Je veux faire une promo le mardi, bonne idée ?", "Faire une promotion", /marge/],
    ["Est-ce que je suis obligé d'afficher les allergènes ?", "Informer sur les allergènes", /^Oui/],
    ["Le terminal de carte bancaire est en panne", "Le terminal de paiement est en panne", /Redémarrez/],
    ["J'ai perdu les clés du restaurant", "Clés perdues ou volées", /serrure/],
    ["Un salarié ne veut pas porter sa tenue", "Un salarié ne porte pas sa tenue", /pourquoi/],
    ["Combien de temps dure un arrêt maladie ?", "Durée d'un arrêt maladie", /médecin/],
    ["Mon concurrent a baissé ses prix, je fais quoi ?", "Un concurrent bouge", /marge/],
    ["Quel message envoyer à un client mécontent ?", "Répondre à un client mécontent", /Bonjour/],
    ["La chaudière est tombée en panne", "Pas de chauffage", /chauffagiste/],
  ])("%s", async (q, titre, attendu) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(attendu);
  });
  it.each([
    ["Quels sont mes points faibles ?", "anomalies"],
    ["Quel est mon mois le plus calme ?", "ventes_detail"],
    ["Combien de personnes pour le réveillon ?", "reservations"],
    ["Quelle est la date de péremption du beurre ?", "stock"],
  ])("%s", async (q, sujet) => expect((await dire(q)).sujet).toBe(sujet));
});

it("après la cuisine, « et en salle ? » parle de la salle (C15-424)", async () => {
  await dire("Combien coûte mon équipe en cuisine ?");
  expect((await dire("et en salle ?", suite)).texte).not.toContain("cuisine");
});
