/** IA.LTAIR : 100 questions posées à neuf (audit 360°, tour 40, C15-346 à 357). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (q: string): Promise<Bloc> => {
  const b = (await repondre(A.ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour40");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour40 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  await createEmployee(A.ctx, {
    establishmentId,
    team: "Cuisine",
    firstName: "Lou",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
  });
  // Quatre samedis : 100, 120, 140 et 160 couverts, soit 130 en moyenne.
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour40",
      rowCount: 4,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-11-28",
      periodTo: "2026-12-19",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    ["2026-11-28", "2026-12-05", "2026-12-12", "2026-12-19"].map((businessDate, i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${i}`,
      formatVersion: 2,
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "10",
      amountHt: "3000.00",
      vatRate: "0.1000",
      vatAmount: "300.00",
      amountTtc: "3300.00",
      covers: 100 + i * 20,
      rowHash: `t40-${i}`,
    })),
  );
}, 60_000);
afterAll(() => pool.end());

describe("IA.LTAIR, tour 40", () => {
  it.each(["Quelle température à cœur pour le poulet ?", "À quelle température cuire un steak haché ?"])(
    "la cuisson n'est jamais confondue avec la température où un produit se garde : %s",
    async (q) => {
      const b = await dire(q);
      expect(b.titre).toBe("Température de cuisson");
      expect(b.texte).not.toMatch(/\d °C/);
    },
  );

  it.each([
    ["Un apprenti peut travailler le dimanche ?", "Un apprenti le dimanche", /moins de 18 ans.*deux jours de repos/],
    ["Est-ce que je paie les heures de formation ?", "Payer les heures de formation", /30 heures par an/],
    ["Un salarié refuse de signer son contrat", "Un salarié qui refuse de signer", /deux jours ouvrables/],
    ["Je peux obliger un salarié à travailler un jour férié ?", "Travailler un jour férié", /Seul le 1er mai/],
    ["Un salarié me demande une attestation de travail", "Attestation de travail", /Attestation employeur/],
    ["J'ai une réservation de 20 personnes samedi", "Un groupe à recevoir", /allergies/],
    ["Quelle est la durée maximale d'une journée de travail ?", "Durée maximale par jour", /cuisinier 11 h/],
    ["Durée maximale de travail par semaine", "Durée maximale par semaine", /48 h/],
    ["C'est quoi le SMIC hôtelier ?", "SMIC", /12,51 €/],
  ])("la règle qui répond : %s", async (q, titre, texte) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(texte);
  });

  it.each([
    ["Quel plat me rapporte le plus d'argent ?", "plats"],
    ["À partir de quelle heure je suis rentable ?", "seuil"],
    ["Les ventes de décembre par semaine", "ca"],
    ["Je n'arrive pas à me connecter à ma caisse", "connexions"],
  ])("le bon sujet : %s", async (q, sujet) => expect((await dire(q)).sujet).toBe(sujet));

  it("un nom absent de la liste est dit, sans donner le chiffre d'un autre", async () => {
    expect((await dire("Quand a eu lieu la dernière livraison de METRO ?")).texte).toMatch(/fournisseur « metro »/);
    expect((await dire("Chez qui le saumon est le moins cher ?")).texte).toMatch(/« saumon »/);
    expect((await dire("Combien de jours de vacances reste-t-il à Marie ?")).texte).toMatch(/« Marie »/);
  });

  it("les couverts à prévoir : la moyenne des quatre mêmes jours, et non un jour déjà passé", async () => {
    for (const q of ["Combien de couverts je dois prévoir samedi ?", "Je dois prévoir combien de couverts le 26 ?"]) {
      const b = await dire(q);
      expect(b.portee).toMatch(/samedi 26 décembre 2026/);
      expect(b.texte).toMatch(/130 couverts en moyenne les 4 derniers samedis, de 100 à 160/);
      expect(b.certitude).toBe("partielle");
    }
    // « Réservés » demande les réservations seules.
    expect((await dire("Combien de couverts réservés samedi ?")).texte).not.toMatch(/en moyenne/);
    // Aucune vente le dimanche : aucun repère inventé.
    expect((await dire("Combien de couverts prévoir dimanche ?")).texte).not.toMatch(/en moyenne/);
  });
});
