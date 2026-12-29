/** IA.LTAIR : questions neuves du tour 86 (C15-990 à 1021, CA15-167, CA15-168). */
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
      rowHash: `tour85-${nom}-${n}`,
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
  T = await makeTenant("tour85");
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
    fingerprint: "tour85-1",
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

describe("les jours, les mois", () => {
  it("les lundis sans vente se comptent, avec leur date", async () => {
    const b = await dire("Combien de lundis sont fermés en novembre ?");
    expect(plat(b.texte)).toBe("1 lundi sans aucune vente, sur 5 lundis.");
    expect(b.points?.join(" ")).toContain("09/11/2026");
    expect(b.certitude).toBe("partielle");
    expect((await dire("Combien de jours ouverts en novembre ?")).titre).toBe("Jours avec des ventes");
  });
  it("le deuxième mois, puis le deuxième plus faible", async () => {
    expect((await dire("Mon meilleur mois de l'année", "et le deuxième ?")).texte).toMatch(/^N° 2 : /);
    const pire = await dire("Mon pire mois", "et le deuxième ?");
    expect(pire.texte).toMatch(/^N° 2 des plus faibles : /);
    expect((await dire("Quel mois je fais le moins ?")).texte).toMatch(/^Votre mois le plus faible est février 2026/);
  });
  it("une charge en jours de ventes, et des couverts par jour", async () => {
    expect(plat((await dire("Mon loyer représente combien de jours de travail ?")).texte)).toMatch(
      /^Environ \d+ jours? de ventes, au rythme de novembre 2026\./,
    );
    expect(plat((await dire("Combien il me faut de ventes par jour pour payer les salaires ?")).texte)).toMatch(
      /^Environ [\d ,]+ € HT par jour.*sur 29 jours ouverts\./,
    );
  });
});

describe("le bon sujet", () => {
  it.each([
    ["Mes tickets resto, ça fait combien ce mois-ci ?", "Moyens de paiement"],
    ["Combien coûte l'Urssaf par mois ?", "Cotisations sociales"],
    ["Je peux mettre le plat du jour à combien ?", "Calculer le prix d'un plat"],
    ["Mon plongeur ne vient pas demain", "Remplacer une personne absente"],
    ["Le poisson de samedi, il est encore bon ?", "Un produit de la veille"],
    ["Combien de repas je peux faire avec 10 kilos de riz ?", "Nombre de portions"],
    ["Un salarié en arrêt maladie, je le paie ?", "Payer un salarié en arrêt maladie"],
    ["Un salarié en arrêt maladie peut-il prendre ses congés ?", "Des congés pendant un arrêt maladie"],
    ["Ai-je encore des contrats à faire signer ?", "Documents à signer"],
    ["Mon chiffre d'affaires sans la TVA ?", "Chiffre d'affaires"],
    ["Payer un four de 5000 euros en 3 fois", "Paiement en 3 fois"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it.each([
    ["Combien j'ai de cartons de vin ?", "stock"],
    ["Il fait combien dans la chambre froide ?", "haccp"],
    ["J'ai reçu une facture de 1200 euros de Metro, c'est normal ?", "achats"],
  ])("%s", async (q, sujet) => {
    const blocs = await poser(q);
    expect(blocs.map((b) => b.sujet)).toEqual([sujet]);
  });
  it("un salaire net n'est pas un coût complet", async () =>
    expect(plat((await dire("Est-ce que je peux embaucher quelqu'un à 1900 net ?")).texte)).toMatch(
      /^1 900,00 € nets coûtent plus/,
    ));
  it("les pannes de l'année, réparées ou non", async () => {
    const b = await dire("Combien de fois le frigo est tombé en panne cette année ?");
    expect(plat(b.texte)).toBe("2 pannes signalées pour cet appareil (cette année), réparées ou non.");
    expect(plat((await dire("Combien de fois le four est tombé en panne cette année ?")).texte)).toMatch(
      /^Aucune panne signalée pour cet appareil/,
    );
  });
});

describe("la conversation continue", () => {
  it.each([
    [["Quand est-ce que je dois payer l'Urssaf ?", "et combien ?"], "Cotisations sociales"],
    [["Il y a une souris en cuisine", "je dois fermer ?"], "Fermer à cause d'un nuisible"],
    [["J'ai un contrôle d'hygiène demain", "je prépare quoi ?"], "Lors d'un contrôle d'hygiène"],
    [["Lou est en arrêt, je fais quoi ?", "et je la paie ?"], "Payer un salarié en arrêt maladie"],
    [["Je peux acheter un four à 5000 euros ?", "et en trois fois ?"], "Paiement en 3 fois"],
    [["Mon food cost est bon ?", "il était à combien le mois dernier ?"], "Coût matière"],
    [["Est-ce que tous les relevés sont faits aujourd'hui ?", "lesquels manquent ?"], "HACCP aujourd'hui"],
  ])("%j", async (questions, titre) => expect((await dire(...questions)).titre).toBe(titre));
  it("après un prix, « c'est cher ? », puis « j'en ai encore ? » : toujours ce produit", async () => {
    expect((await dire("Prix du beurre", "c'est cher ?")).titre).toBe("Prix : beurre");
    expect((await dire("Prix du beurre", "c'est cher ?", "j'en ai encore ?")).titre).toBe("Stock : beurre");
  });
  it("le mois dernier est bien celui de la réponse", async () =>
    expect((await dire("Mon food cost est bon ?", "il était à combien le mois dernier ?")).portee).toContain(
      "novembre 2026",
    ));
});
