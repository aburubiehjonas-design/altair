/** IA.LTAIR : questions posées à neuf (audit 360°, tour 36, C15-289 à 300, CA15-50 à 52). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
/** Les blocs de la dernière question d'une conversation. */
const blocs = async (...questions: string[]): Promise<Bloc[]> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  return r!.blocs.map((b) => ({ ...b, texte: plat(b.texte) }));
};
const dire = async (...questions: string[]) => (await blocs(...questions))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour36");
  const organizationId = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Tour36 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Table Test" })).id;
  await createEmployee(A.ctx, {
    establishmentId,
    team: "Salle",
    firstName: "Lou",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
  });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour36",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2025-01-10",
      periodTo: "2026-12-22",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // 2025 : 100 + 200 € HT avant le 24 décembre, 400 € après. 2026 : 1 000 € en novembre, 1 500 € en décembre.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2025-01-10", "100.00", "10.00", "110.00"],
        ["2025-12-10", "200.00", "20.00", "220.00"],
        ["2025-12-24", "50.00", "5.00", "55.00"],
        ["2025-12-30", "400.00", "40.00", "440.00"],
        ["2026-11-10", "1000.00", "100.00", "1100.00"],
        ["2026-12-10", "1500.00", "150.00", "1650.00"],
      ] as const
    ).map(([businessDate, amountHt, vatAmount, amountTtc], n) => ({
      organizationId,
      establishmentId,
      batchId: batch!.id,
      ticketRef: `T${n}`,
      rowHash: `tour36-${n}`,
      businessDate,
      quantity: "1",
      amountHt,
      vatRate: "10",
      vatAmount,
      amountTtc,
      covers: 10,
    })),
  );
});
afterAll(() => pool.end());

describe("périodes", () => {
  it("l'an dernier à la même date s'arrête à cette date", async () => {
    for (const q of [
      "CA de l'année dernière à la même date",
      "combien on avait fait l'an dernier à la même date ?",
      "le CA de l'an passé à pareille époque",
    ]) {
      const b = await dire(q);
      expect(b.texte, q).toMatch(/^300,00 € HT/);
      expect(b.texte, q).toContain("du 1er janvier au 23 décembre 2025");
      expect(b.texte, q).not.toContain("pas compris");
    }
    expect((await dire("CA d'il y a un an jour pour jour")).texte).toMatch(/^50,00 € HT/);
    expect((await dire("CA de l'année dernière")).texte).toMatch(/^750,00 € HT/);
  });

  it("la semaine pro est la semaine prochaine", async () => {
    expect((await dire("qui travaille la semaine pro ?")).portee).toContain("du 28 décembre 2026 au 3 janvier 2027");
  });

  it("la TVA à payer en janvier est celle du mois de janvier qui vient", async () => {
    const janvier = await dire("TVA à payer en janvier");
    expect(janvier.texte).toContain("150,00 €");
    expect(janvier.texte).toContain("décembre 2026");
    expect((await dire("TVA à payer en novembre")).texte).toContain("100,00 €");
    expect((await dire("TVA à payer en janvier 2026")).portee).toContain("janvier 2026");
  });
});

describe("sens de la question", () => {
  it("une baisse supposée est vérifiée avant les chiffres", async () => {
    expect((await dire("Pourquoi mon CA baisse ?")).texte).toMatch(/^Vos ventes sont en hausse : \+50,0 %/);
    expect((await dire("Pourquoi mes couverts augmentent ?")).sujet).toBe("couverts");
  });

  it("un seul sujet quand la question n'en a qu'un", async () => {
    const seul = async (q: string) => (await blocs(q)).map((b) => b.sujet);
    expect(await seul("On est à combien de couverts depuis lundi ?")).toEqual(["couverts"]);
    expect(await seul("Combien de CA me manque-t-il pour atteindre l'objectif du mois ?")).toEqual(["objectif"]);
    expect(await seul("Combien de tables pour le 31 décembre ?")).toEqual(["reservations"]);
    expect(await seul("Y a-t-il un groupe de prévu cette semaine ?")).toEqual(["reservations"]);
    expect(await seul("Combien d'anomalies HACCP ce mois-ci ?")).toEqual(["haccp"]);
  });

  it("la suite sur la même personne garde ses horaires", async () => {
    const b = await dire("Lou commence à quelle heure samedi ?", "et il finit quand ?");
    expect(b.titre).toContain("Lou");
    expect(b.portee).toContain("26 décembre 2026");
  });

  it("ce qui n'est pas suivi est dit, sans chiffre voisin", async () => {
    for (const [q, titre] of [
      ["J'ai commandé quoi hier ?", "Commandes passées"],
      ["Un client me réclame une facture, je fais comment ?", "Facture pour un client"],
      ["Mes salaires vont-ils augmenter le mois prochain ?", "Salaires à venir"],
    ] as const) {
      const b = await dire(q);
      expect(b.titre, q).toBe(titre);
      expect(b.certitude, q).toBe("absente");
      expect(b.texte, q).not.toMatch(/\d €/);
    }
  });

  it("les règles demandées en mots simples donnent la règle et sa source", async () => {
    for (const [q, titre] of [
      ["Est-ce que je dois payer les pauses ?", "Pauses et paie"],
      ["Un temps plein c'est combien d'heures en restauration ?", "Temps plein"],
      ["Combien de temps à l'avance je dois afficher le planning ?", "Prévenir l'équipe de ses horaires"],
      ["Combien de temps je garde un plat témoin ?", "Plats témoins"],
    ] as const) {
      const b = await dire(q);
      expect(b.titre, q).toBe(titre);
      expect(b.texte, q).toContain("Source");
    }
    // Les heures de l'équipe restent des heures, et non la règle.
    expect((await dire("combien d'heures a fait l'équipe ce mois-ci")).titre).not.toBe("Temps plein");
  });
});
