/** IA.LTAIR : 100 questions posées à neuf (audit 360°, tour 40, C15-346 à 357). Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
let site: string;
const dire = async (...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour40");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour40 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
  site = establishmentId;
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
  it.each(["Quelle température à cœur pour le poulet ?", "Quelle température pour cuire du porc ?"])(
    "la cuisson n'est jamais confondue avec la température où un produit se garde : %s",
    async (q) => {
      const b = await dire(q);
      expect(b.titre).toBe("Température de cuisson");
      // La cuisson à cœur (Anses), et jamais les 4 °C où le produit se garde.
      expect(b.texte.match(/\d+ °C/g)).toEqual(["70 °C"]);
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
    ["Je pars en vacances, que dois-je préparer ?", "Préparer votre absence", /planning/],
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
    ["Combien de repas offerts ce mois-ci ?", "caisse"],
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

  it("les suites gardent le sujet et la période", async () => {
    const jour = await dire("Mes ventes de décembre", "par jour", "le meilleur jour");
    expect(jour.titre).toBe("Meilleures journées");
    expect(jour.portee).toMatch(/décembre 2026/);
    expect((await dire("Quels produits se vendent le mieux ?", "les 10 premiers")).sujet).toBe("meilleures_ventes");
    expect((await dire("Mes avis", "qu'est-ce qu'ils reprochent ?")).sujet).toBe("avis");
  });

  it("« tickets par jour » donne la moyenne, puis le total", async () =>
    expect((await dire("Combien de tickets par jour en moyenne ?")).texte).toMatch(
      /^1 tickets? par jour de vente en moyenne \(3 jours\)\. En tout : 3 tickets/,
    ));

  // Contre-audit du 25/12 (CA15-59 à CA15-62) : la règle, avec d'autres phrases que celles qui étaient citées.
  it.each([
    ["L'inspection du travail débarque, je sors quoi ?", "Contrôle du travail"],
    ["Un inspecteur du travail arrive demain, quels papiers préparer ?", "Contrôle du travail"],
    ["Un contrôleur de la DDPP est là", "Lors d'un contrôle d'hygiène"],
    ["Un salarié est tombé dans la cuisine, je fais quoi ?", "Accident au travail"],
    ["Le commis a glissé en réserve", "Accident au travail"],
    ["Ma serveuse s'est ouvert la main", "Accident au travail"],
    ["Un client est tombé dans la salle", "Un client blessé"],
    ["J'ai combien de jours pour déclarer un accident ?", "Accident du travail"],
    ["TVA sur un café à emporter ?", "Taux de TVA"],
    ["Qui n'a pas badgé aujourd'hui ?", "Pointages manquants"],
    ["Réserve une table pour 4 demain", "Je ne fais aucune action à votre place"],
  ])("contre-audit : %s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));

  it.each([
    ["Ma huile de friture est à 26 % polaires, je la change ?", /^Oui, changez-la : 26 %/],
    ["Composés polaires à 25,5 %", /^Oui/],
    ["L'huile est à 25 % de composés polaires, c'est bon ?", /^C'est dans la limite/],
    ["Mon coût matière est à 41 %, je fais quoi ?", /repère courant/],
    ["Ma masse salariale est à 45 %, que faire ?", /repère/],
  ])("une mesure donnée est comparée à sa limite : %s", async (q, texte) =>
    expect((await dire(q)).texte).toMatch(texte),
  );

  it("un frigo en retard de relevé ne montre pas les retards de l'équipe", async () => {
    const r = await repondre(A.ctx, "Quel frigo est en retard de relevé ?", vue, null, NOW);
    expect(r.blocs.map((b) => b.sujet)).toEqual(["haccp"]);
  });

  it("les heures sup d'une semaine passée se comptent avec le contrat de cette semaine-là", async () => {
    const C = schema.employeeContracts;
    const [ancien] = await db
      .select()
      .from(C)
      .where(and(eq(C.organizationId, A.ctx.organizationId), isNull(C.endDate)));
    for (const j of [16, 17, 18, 19, 20])
      await createShift(A.ctx, {
        establishmentId: site,
        employeeId: ancien!.employeeId,
        date: `2026-11-${j}`,
        startTime: "09:00",
        endTime: "17:00",
        breakMinutes: 0,
      });
    // 35 h jusqu'au 30 novembre, 39 h depuis : 40 h en novembre font 5 h de plus, et non 1 h.
    await db.update(C).set({ endDate: "2026-11-30" }).where(eq(C.id, ancien!.id));
    const { id: _id, ...copie } = ancien!;
    await db.insert(C).values({ ...copie, startDate: "2026-12-01", weeklyHours: "39" });
    expect((await dire("Combien d'heures sup en novembre ?")).texte).toBe("Lou Fictif : 5 h supplémentaires.");

    // Semaine à cheval : (35 h + 6 × 39 h) ÷ 7 = 38 h 26 de seuil, soit 1 h 34 de plus pour 40 h travaillées.
    for (const j of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
      await createShift(A.ctx, {
        establishmentId: site,
        employeeId: ancien!.employeeId,
        date: j,
        startTime: "09:00",
        endTime: "17:00",
        breakMinutes: 0,
      });
    const melee = await dire("Combien d'heures sup du 30 novembre au 6 décembre ?");
    expect(melee.texte).toBe("Lou Fictif : 1 h 34 supplémentaires.");
    expect(melee.aSavoir!.join(" ")).toMatch(/au prorata des jours/);
  });
});
