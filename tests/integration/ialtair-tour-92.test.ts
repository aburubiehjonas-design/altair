/** IA.LTAIR : questions neuves du tour 92 (C15-1180 à 1217). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { saveBudget } from "@/lib/services/finance/budget";
import { createExpense } from "@/lib/services/finance/expenses";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { eq } from "drizzle-orm";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createEmployee } from "@/lib/services/team/team";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour92-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour92");
  const est = await adresse(T, "Bistrot Essai", ventes);
  // Un second restaurant, plus petit, avec un café offert.
  const petit = await adresse(T, "Cantine Essai", [
    ["2026-11-10", "80.00", "Midi", 2, "Formule midi"],
    ["2026-12-10", "90.00", "Midi", 2, "Formule midi"],
    ["2026-12-10", "0.00", "Midi", null, "Café gourmand offert"],
  ]);
  for (const establishmentId of [est, petit])
    await saveBudget(T.ctx, { establishmentId, month: "2026-12", revenueHt: "10000" });
  await db.insert(schema.reviews).values({
    organizationId: T.org.id,
    establishmentId: est,
    source: "google",
    reviewedOn: "2026-12-20",
    rating: 5,
    text: "Parfait.",
    fingerprint: "tour92-1",
    createdBy: T.userId,
  });
  for (const [category, amountHt] of [
    ["energy", "300"],
    ["rent", "1000"],
    ["insurance", "150"],
    ["payroll", "5000"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId: est,
      category,
      label: "Charge fictive",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt,
      vatRate: "0",
      dataStatus: "real_unvalidated",
    } as never);
  for (const [name, prix, jour] of [
    ["Crèmerie Essai", "10.00", "2026-12-02"],
    ["Boucherie Essai", "30.00", "2026-12-03"],
    ["Cave Essai", "20.00", "2026-12-04"],
  ] as const)
    await createInvoice(T.ctx, {
      establishmentId: est,
      supplierId: (await createSupplier(T.ctx, { name })).id,
      invoiceNumber: `F-${jour}`,
      invoiceDate: jour,
      lines: [
        {
          label: name === "Crèmerie Essai" ? "Beurre doux" : `Produit ${name}`,
          category: "food" as const,
          quantity: "10",
          unit: "kg",
          unitPriceHt: prix,
          vatRate: "5.5",
          trackPrice: true,
        },
      ],
    });
  const [beurre] = await db
    .select({ id: schema.purchaseItems.id })
    .from(schema.purchaseItems)
    .where(eq(schema.purchaseItems.name, "Beurre doux"));
  const inv = await createInventory(T.ctx, { establishmentId: est, countDate: "2026-12-20" });
  await saveInventoryCounts(T.ctx, inv.id, [{ itemId: beurre!.id, quantity: "7" }]);
  await validateInventory(T.ctx, inv.id);
  await db.insert(schema.bankAccounts).values({
    organizationId: T.org.id,
    establishmentId: est,
    name: "Compte fictif",
    openingBalance: "1000",
    openingDate: "2026-11-01",
    createdBy: T.userId,
  });
  const equipe: string[] = [];
  for (const firstName of ["Lou", "Yanis"])
    equipe.push(
      (
        await createEmployee(T.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Fictif",
          contract: {
            kind: "cdi",
            startDate: "2025-11-03",
            position: "Serveur",
            weeklyHours: "35",
            hourlyRateGross: "13",
          },
        })
      ).id,
    );
  await db.insert(schema.shifts).values(
    [
      [equipe[0]!, "2026-12-19", "10:00", "15:00"],
      [equipe[0]!, "2026-12-24", "18:00", "22:00"],
      [equipe[0]!, "2026-12-26", "10:00", "15:00"],
      [equipe[1]!, "2026-12-26", "18:00", "23:00"],
    ].map(([employeeId, date, startTime, endTime]) => ({
      organizationId: T.org.id,
      establishmentId: est,
      employeeId: employeeId!,
      date: date!,
      team: "Salle",
      startTime: startTime!,
      endTime: endTime!,
      createdBy: T.userId,
    })),
  );
  await db.insert(schema.payrollParameters).values({
    organizationId: T.org.id,
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "42",
    createdBy: T.userId,
  });
  await setWeekPublished(T.ctx, est, "2026-12-21", true);
  const [frigo] = await db
    .insert(schema.equipment)
    .values({
      organizationId: T.org.id,
      establishmentId: est,
      name: "Réfrigérateur 1",
      kind: "refrigerateur",
      createdBy: T.userId,
    })
    .returning({ id: schema.equipment.id });
  const panne = {
    organizationId: T.org.id,
    establishmentId: est,
    equipmentId: frigo!.id,
    reportedBy: T.userId,
    severity: "bloquant",
  };
  await db.insert(schema.maintenanceIssues).values([
    { ...panne, title: "Ne refroidit plus", status: "resolu", reportedAt: new Date("2026-03-02T09:00:00Z") },
    { ...panne, title: "Porte cassée", reportedAt: new Date("2026-12-10T09:00:00Z") },
    { ...panne, title: "Bruit", status: "resolu", reportedAt: new Date("2025-06-10T09:00:00Z") },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR : questions neuves, tour 92", () => {
  it.each([
    ["Donne-moi trois idées pour vendre plus", "Vendre plus"],
    ["Comment augmenter mon chiffre d'affaires ?", "Vendre plus"],
    ["Comment vendre plus de vin ?", "En vendre plus"],
    ["Quels contrôles je dois faire tous les jours ?", "Les contrôles d'hygiène de chaque jour"],
    ["Le site ne marche pas", "ALTAIR ne répond pas bien"],
    ["La caisse ne marche pas", "La caisse ou son imprimante est en panne"],
    ["Je me suis trompé dans l'inventaire", "Corriger un inventaire"],
    ["Combien de temps je garde les photos des tickets ?", "Garder les factures"],
    ["On a reçu un avis 1 étoile injuste", "Un avis injuste ou faux"],
    ["Que faire des restes de la cuisine ?", "Les restes de la cuisine"],
    ["J'ai embauché Paul hier, il manque quoi ?", "Une personne vient d'être embauchée"],
    ["Alerte-moi si le CA baisse", "Recevoir une alerte"],
    ["Retirer du salaire pour un retard", "Retirer de l'argent sur un salaire"],
    ["Quel est le salaire minimum en 2027 ?", "Le SMIC au 01/01/2027"],
    ["Combien il y a de places dans ma salle ?", "Tables de la salle"],
    ["Une machine à café coûte combien ?", "Prix d'un appareil"],
    ["Pourquoi je fais moins de couverts le mardi ?", "Couverts et ticket moyen le mardi"],
    ["Le client du midi dépense combien ?", "Ticket moyen le midi"],
    ["Combien on fait par employé ?", "Ventes par personne"],
    ["Que penses-tu de mes chiffres ?", "Compte rendu"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });

  it("lit la bonne donnée", async () => {
    expect((await dire("Combien j'ai de serveurs samedi ?")).sujet).toBe("equipe_jour");
    expect((await dire("Combien je paie mes fournisseurs par mois en moyenne ?")).titre).toBe("Achats moyens par mois");
    const heures = await dire("Est-ce que Lou a fait ses heures ?");
    expect([heures.sujet, heures.texte]).toEqual(["absences", expect.stringContaining("Lou")]);
    expect((await dire("Combien de repas je dois servir pour payer le loyer ?")).sujet).toBe("seuil");
    const pret = await dire("Combien de temps il me faut pour rembourser 20 000 € ?");
    expect(plat(pret.titre)).toBe("Résultat estimé, mois par mois");
  });

  it.each([
    [["Pourquoi je fais moins de couverts le mardi ?", "et le mercredi ?"], "Couverts et ticket moyen le mercredi"],
    [["Quel est le prochain jour férié ?", "on ouvre ?"], "Ouvrir un jour férié"],
    [["Une serveuse est enceinte", "elle peut porter des charges ?"], "Une salariée enceinte et les charges"],
    [["Je me suis trompé dans l'inventaire", "je corrige où ?"], "Corriger un inventaire"],
    [["On a reçu un avis 1 étoile", "je peux le supprimer ?"], "Un avis injuste ou faux"],
    [["Le poulet sent mauvais", "je le rends au fournisseur ?"], "Un produit douteux"],
    [["Un salarié me demande une avance", "je suis obligé ?"], "Acompte ou avance sur salaire"],
    [["J'ai trop de stock de vin", "comment l'écouler ?"], "En vendre plus"],
    [["Le chauffe-eau est cassé", "je peux ouvrir sans eau chaude ?"], "Plus d'eau chaude"],
    [["Lou arrive toujours en retard", "je peux lui retirer du salaire ?"], "Retirer de l'argent sur un salaire"],
    [["Que veut dire DLC ?", "et DDM ?"], "DDM"],
    [["Mon résultat après impôts en novembre", "et avant ?"], "Bénéfice avant impôt estimé"],
  ] as const)("garde le sujet : %j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });

  it("explique un écart demandé avec « pourquoi c'est mieux »", async () => {
    expect((await dire("Compare novembre et décembre", "pourquoi c'est mieux ?")).texte).toContain(
      "Voici ce que vos chiffres montrent",
    );
    expect((await dire("Mes avis sont bons ?", "le dernier disait quoi ?")).texte).toContain("Le dernier avis");
  });
});
