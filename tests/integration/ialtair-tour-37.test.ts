/** IA.LTAIR : 297 questions posées à neuf (audit 360°, tour 37, C15-301 à 312). Attendus posés à la main. */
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
/** Le premier bloc de la dernière question d'une conversation. */
const dire = async (...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: plat(b.texte) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour37");
  const organizationId = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Tour37 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Table Test" })).id;
  await createEmployee(A.ctx, {
    establishmentId,
    team: "Cuisine",
    firstName: "Lou",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
  });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour37",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2025-01-10",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // 2025 : 300 € HT avant le 24 décembre, 400 € après. 2026 : 100 € en octobre, 200 € en novembre, 300 € en décembre.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2025-01-10", "100.00", "10.00", "110.00", 5],
        ["2025-12-10", "200.00", "20.00", "220.00", 5],
        ["2025-12-30", "400.00", "40.00", "440.00", 5],
        ["2026-10-10", "100.00", "10.00", "110.00", 4],
        ["2026-11-10", "200.00", "20.00", "220.00", 8],
        ["2026-12-23", "300.00", "30.00", "330.00", 12],
      ] as const
    ).map(([businessDate, amountHt, vatAmount, amountTtc, covers], n) => ({
      organizationId,
      establishmentId,
      batchId: batch!.id,
      ticketRef: `T${n}`,
      rowHash: `tour37-${n}`,
      businessDate,
      quantity: "1",
      amountHt,
      vatRate: "10",
      vatAmount,
      amountTtc,
      covers,
    })),
  );
});
afterAll(() => pool.end());

describe("conversations", () => {
  it("la même période, un an avant, garde les mêmes jours, puis donne la progression", async () => {
    const annee = "J'ai fait combien de CA depuis le 1er janvier ?";
    const avant = await dire(annee, "et sur la même période l'an dernier ?");
    expect(avant.texte).toMatch(/^300,00 € HT/);
    expect(avant.portee).toContain("2025");
    const progres = await dire(annee, "et sur la même période l'an dernier ?", "ça fait quelle progression ?");
    expect(progres.texte).toMatch(/^600,00 € HT/);
    expect(JSON.stringify(progres)).toMatch(/\+100,0/);
  });
  it("une comparaison passe aux couverts sans changer de mois", async () => {
    const b = await dire("Compare novembre et octobre", "en couverts ?");
    expect(b.sujet).toBe("couverts");
    expect(b.portee).toContain("novembre 2026");
    expect(b.texte).toMatch(/^8 couverts/);
  });
  it("« elle fait combien d'heures » après un contrat reste sur la personne", async () => {
    const b = await dire("Lou est en CDI ?", "elle fait combien d'heures ?");
    expect(b.titre).toContain("Lou");
    expect(b.texte).toContain("35 h par semaine");
  });
  it("« je l'atteins quel jour du mois » après le seuil parle du seuil", async () => {
    expect((await dire("Quel est mon seuil de rentabilité ?", "je l'atteins quel jour du mois ?")).sujet).toBe("seuil");
  });
});

describe("sens de la question", () => {
  it("chaque question va à son sujet", async () => {
    for (const [q, sujet] of [
      ["Combien de personnes en cuisine samedi soir ?", "equipe_jour"],
      ["Combien de personnes prévues samedi soir ?", "reservations"],
      ["Il y a combien de personnes au total ce soir ?", "reservations"],
      ["Le chef m'a dit qu'on jette trop, combien ?", "stock"],
      ["Quel objectif je devrais me fixer pour janvier ?", "prevision_ca"],
      ["Combien je dépense par jour en moyenne ?", "charges"],
      ["Je suis rentable depuis quand ?", "seuil"],
      ["Lou est en CDI ?", "documents"],
      ["Lou a commencé quand ?", "equipe_jour"],
      ["Mes ventes sont à jour ?", "connexions"],
      ["Prépare-moi la réunion de lundi", "compte_rendu"],
      ["Bon courage", "politesse"],
    ] as const)
      expect((await dire(q)).sujet, q).toBe(sujet);
    expect((await dire("Combien de jours d'ouverture ce mois-ci ?")).texte).toMatch(/^1 jour avec des ventes/);
  });
  it("ce qui n'est pas suivi est dit, sans chiffre voisin", async () => {
    for (const [q, titre] of [
      ["Combien j'ai déposé à la banque ce mois-ci ?", "Dépôts d'espèces"],
      ["Combien coûte mon crédit chaque mois ?", "Emprunts"],
      ["Combien de RTT il reste à Lou ?", "RTT"],
      ["Une table pour 6 est possible samedi ?", "Table disponible"],
      ["Combien coûte ALTAIR ?", "Votre abonnement ALTAIR"],
      ["Combien de fois je tourne mes tables ?", "Tables de la salle"],
      ["Et si je perds un serveur ?", "Simuler un départ"],
      ["Quel est le numéro du plombier ?", "Coordonnées utiles"],
      ["Combien de temps je garde une sauce maison ?", "Conserver un produit"],
    ] as const) {
      const b = await dire(q);
      expect(b.titre, q).toBe(titre);
      expect(b.certitude, q).toBe("absente");
    }
  });
  it("les règles et les gestes demandés en mots simples", async () => {
    for (const [q, titre, dit] of [
      ["Que faire si un frigo est à 8 degrés ?", "Température d'un appareil", "hors limite"],
      ["Que faire si un frigo est à 3 degrés ?", "Température d'un appareil", "dans la limite"],
      ["La livraison de poisson est arrivée à 5 degrés, je fais quoi ?", "Température d'un produit", "Refusez"],
      [
        "Un client a été malade, je fais quoi ?",
        "Un client a été malade",
        "Deux personnes ou plus|deux personnes ou plus",
      ],
      ["L'inspecteur arrive, je montre quoi ?", "Lors d'un contrôle d'hygiène", "plan de maîtrise sanitaire"],
      ["Combien de temps pour refroidir un plat ?", "Refroidir un plat", "deux heures"],
      ["Je peux recongeler de la viande ?", "Recongeler un produit", "^Non"],
      ["Un mineur peut servir de l'alcool ?", "Mineur et alcool", "^Non"],
      ["Un apprenti de 17 ans peut finir à minuit ?", "Travail d'un mineur le soir", "22 h"],
      ["Faut-il un permis pour vendre de l'alcool ?", "Vendre de l'alcool", "permis d'exploitation"],
      ["Les tickets resto c'est accepté jusqu'à combien ?", "Titres-restaurant", "^25 €"],
      ["Je dois payer les extras comment ?", "Payer un extra", "DPAE"],
      ["Combien d'heures max par jour en cuisine ?", "Durée maximale par jour", "cuisinier 11 h"],
      ["Combien d'heures max par semaine ?", "Durée maximale par semaine", "48 h"],
      ["Explique-moi ce que veut dire la marge", "Marge", "marchandises"],
      ["Mes données sont privées ?", "Vos données", "visibles que par vous"],
      ["Tu peux te tromper ?", "Fiabilité de mes réponses", "^Oui"],
      ["C'est férié quand ?", "Jours fériés", "Noël"],
    ] as const) {
      const b = await dire(q);
      expect(b.titre, q).toBe(titre);
      expect(b.texte, q).toMatch(new RegExp(dit));
    }
  });
});
