/** IA.LTAIR : questions neuves du tour 84 (C15-956 à 966). */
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
      rowHash: `tour84-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n)).flatMap((d) => {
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
  T = await makeTenant("tour84");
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
    fingerprint: "tour84-1",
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
});
afterAll(async () => {
  await pool.end();
});

describe("la conversation garde le sujet et la date", () => {
  it("le même jour, un an plus tôt", async () => {
    const b = await dire("On a fait combien hier midi ?", "et le même jour il y a un an ?");
    expect(b.portee).toContain("décembre 2025");
    expect(b.portee).toMatch(/^(?:lundi|mardi|mercredi) \d+ décembre 2025/);
  });
  it("après le seuil, depuis quel jour", async () => {
    const b = await dire("Je suis au-dessus du point mort ce mois-ci ?", "depuis quel jour ?");
    expect(b.sujet).toBe("seuil");
  });
  it("les réservations du jour cité", async () =>
    expect((await dire("Le jour de l'an je suis ouvert ?", "combien de réservations ?")).portee).toContain("janvier"));
  it("le plus gros fournisseur est nommé d'abord, puis sur l'année", async () => {
    const q = "Quel est mon plus gros fournisseur ?";
    expect(plat((await dire(q)).texte)).toBe(
      "Boucherie Essai, 300,00 € HT d'achats, soit 50,0 % du total. En tout : 600,00 € HT en 3 factures.",
    );
    const suite = await dire(q, "je lui ai acheté pour combien cette année ?");
    expect(suite.texte).toMatch(/^Boucherie Essai/);
    expect(suite.portee).toContain("1er janvier");
  });
  it("midi ou soir, puis le week-end", async () =>
    expect((await dire("Quel service marche le mieux, midi ou soir ?", "et le week-end ?")).titre).toBe(
      "Le midi le week-end, le soir le week-end",
    ));
  it("deux mois comparés, puis la masse salariale", async () =>
    expect((await dire("Compare novembre et octobre", "et le ticket moyen ?")).texte).toMatch(/octobre/));
});

describe("le verdict ou le calcul demandé d'abord", () => {
  it("un coût du personnel trop haut", async () => {
    const q = "La masse salariale de novembre est trop haute ?";
    expect(plat((await dire(q)).texte)).toMatch(/^Oui, elle dépasse le repère de 35 %\. Pour y revenir .*€ de moins\./);
    expect((await dire(q, "de combien faut-il la baisser ?")).texte).toMatch(/^Oui, elle dépasse/);
    expect((await dire("Masse salariale de novembre")).texte).toMatch(/^Le personnel/);
  });
  it("« je suis dans les clous ? » : « oui » sous le repère, « non » au-dessus (tour 190)", async () => {
    expect(plat((await dire("Je suis dans les clous sur le personnel en novembre ?")).texte)).toMatch(
      /^Non, vous dépassez le repère de 35 %\./,
    );
    // Le même mois avec de très grosses ventes, retirées ensuite pour les autres essais.
    const [{ id: _id, ...vente }] = (await db.select().from(schema.salesEntries).limit(1)) as [
      typeof schema.salesEntries.$inferSelect,
    ];
    const [grosse] = await db
      .insert(schema.salesEntries)
      .values({
        ...vente,
        businessDate: "2026-11-10",
        ticketRef: "grosse-vente",
        rowHash: "grosse-vente",
        amountHt: "1000000",
        vatRate: "0",
        vatAmount: "0",
        amountTtc: "1000000",
      })
      .returning({ id: schema.salesEntries.id });
    try {
      expect(plat((await dire("Je suis bon sur le personnel en novembre ?")).texte)).toMatch(
        /^Oui, vous êtes sous le repère de 35 %\./,
      );
    } finally {
      await db.delete(schema.salesEntries).where(eq(schema.salesEntries.id, grosse!.id));
    }
  });
  it("des avis sans période d'avant ne se comparent pas", async () => {
    const b = await dire("Mes avis sont meilleurs qu'avant ?");
    expect(b.texte).toMatch(/^Je ne peux pas comparer/);
    expect(b.certitude).toBe("partielle");
    expect((await dire("Mes avis")).texte).not.toContain("comparer");
  });
  it("ce qui reste une fois les salaires payés", async () =>
    expect(plat((await dire("Combien il me reste sur le compte après les salaires ?")).texte)).toMatch(
      /^Il resterait environ -?.4 000,00 € après un mois de salaires/,
    ));
  it("se verser un montant ce mois-ci", async () =>
    expect(plat((await dire("Je peux me verser 2000 euros ce mois-ci ?")).texte)).toContain(
      "Avec 2 000,00 € de moins",
    ));
  it("un mois à venir difficile : face à l'an dernier", async () =>
    expect((await dire("Est-ce que janvier va être difficile au Bistrot Essai ?")).texte).toContain("un an avant"));
  it.each(["Combien je dépense en beurre par mois ?", "Achats de beurre"])("les achats d'un produit : %s", async (q) =>
    expect(plat((await dire(q)).texte)).toMatch(/^100,00 € HT d'achats « beurre »/),
  );
  it("les achats d'un mois restent les achats d'un mois", async () =>
    expect((await dire("Achats de décembre")).titre).toBe("Achats"));
});

describe("les remarques de la relecture du tour 83 (CA15-158 à 161)", () => {
  it.each([
    ["Sacha demande une augmentation de 10 %", "Un salarié demande une augmentation"],
    ["Sacha demande une augmentation de 100 euros", "Coût d'une augmentation"],
    ["Une prime de 200 euros pour Sacha ça coûte combien ?", "Coût d'une prime"],
    ["Combien d'argent est rentré ce mois-ci ?", "Argent reçu en banque"],
    ["C'est quoi ma plus grosse dépense à venir ?", "Sorties d'argent prévues"],
    ["Le client dit que la viande est trop cuite", "Un client n'aime pas son plat"],
    ["Le vin est resté dehors toute la nuit", "Une boisson restée hors du froid"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("un mois contre le même, l'an passé", async () =>
    expect((await dire("Novembre contre novembre dernier")).texte).toContain("novembre 2025"));
  it("une prime ne se paie qu'une fois", async () =>
    expect(plat((await dire("Une prime de 200 euros pour Lou")).texte)).toContain("200,00 € brut une seule fois"));
  it("un fournisseur qui augmente n'est pas un salarié", async () =>
    expect((await dire("Le boucher demande une augmentation de 10 %")).titre).not.toContain("salarié"));
  it("un mois et le même, un an avant", async () =>
    expect((await dire("Est-ce que novembre était mieux que novembre d'avant ?")).texte).toContain("novembre 2025"));
});
