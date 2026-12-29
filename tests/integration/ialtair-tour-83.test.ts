/** IA.LTAIR : questions neuves du tour 83 (CA15-100, CA15-154 à 157, C15-937 à 955). */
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
      rowHash: `tour83-${nom}-${n}`,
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
  T = await makeTenant("Tour83");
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
    fingerprint: "tour83-1",
    createdBy: T.userId,
  });
  for (const [category, amountHt] of [
    ["energy", "300"],
    ["rent", "1000"],
    ["insurance", "150"],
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

describe("hygiène", () => {
  it.each(["La viande a une drôle de couleur", "Le jambon est vert"])("%s", async (q) =>
    expect((await dire(q)).titre).toBe("Un produit douteux"),
  );
  it("des glaces fondues ne se recongèlent pas", async () =>
    expect((await dire("J'ai laissé les glaces fondre")).texte).toMatch(/^Ne recongelez jamais/));
  it("des glaces livrées fondues restent une livraison", async () =>
    expect((await dire("Les glaces sont arrivées fondues")).titre).toBe("Livraison trop chaude"));
  it("un vin resté dehors n'est pas un plat", async () =>
    expect((await dire("Le vin est resté dehors toute la nuit")).titre).not.toBe("Un plat hors du froid"));
  it("les nettoyages, et non tous les contrôles", async () =>
    expect((await dire("Quelqu'un a nettoyé la cuisine hier ?")).titre).toMatch(/nettoyage/i));
});

describe("comparer", () => {
  it.each(["Ventes de juillet par rapport à l'année d'avant", "CA d'octobre contre l'année précédente"])(
    "%s",
    async (q) => expect((await dire(q)).texte).toMatch(/par rapport à un an avant \((?:juillet|octobre) 2025\)/),
  );
  it("une année face à l'année d'avant reste une année", async () =>
    expect((await dire("2026 par rapport à l'année d'avant")).texte).toContain("2025"));
  it("c'était mieux que l'année d'avant ? ne donne pas la semaine d'avant", async () => {
    const t = (await dire("Ventes du 14 juillet", "c'était mieux que l'année d'avant ?")).texte;
    expect(t).toMatch(/un an avant|2025/);
    expect(t).not.toContain("mardi d'avant");
  });
  it("Noël face au Noël d'avant, et non hier", async () => {
    const b = await dire("J'ai fait plus ou moins que l'année dernière à Noël ?");
    expect(b.portee).toContain("25 décembre 2025");
  });
  it("depuis l'été, mois par mois", async () =>
    expect((await dire("Mes ventes ont augmenté de combien depuis l'été ?")).titre).toBe("Ventes mois par mois"));
  it("à cause de quoi", async () =>
    expect((await dire("Mon chiffre a baissé, c'est à cause de quoi ?")).texte).not.toContain("je n'ai pas compris"));
  it("la moyenne du métier n'est pas inventée", async () =>
    expect((await dire("C'est quoi le ticket moyen d'un restaurant normal ?")).texte).toMatch(
      /^Je n'ai pas les chiffres/,
    ));
});

describe("équipe, clients et prix", () => {
  it("le sureffectif se lit jour par jour", async () =>
    expect((await dire("Quel jour je suis en sureffectif ?")).sujet).toBe("personnel"));
  it("une réponse ne se répète pas", async () =>
    expect(await poser("On fait combien de couverts en moyenne le samedi soir ?")).toHaveLength(1));
  it("des clients nouveaux ne sont pas des couverts", async () =>
    expect((await dire("Combien de clients nouveaux ce mois-ci ?")).sujet).toBe("clients"));
  it("des tables ce soir sont des réservations", async () => {
    expect((await dire("Combien j'ai de tables ce soir ?")).sujet).toBe("reservations");
    expect((await dire("Combien j'ai de tables ce soir ?", "et demain midi ?")).sujet).toBe("reservations");
    expect((await dire("Combien de tables j'ai en salle ?")).titre).toBe("Tables de la salle");
  });
  it.each(["Si j'augmente Lou de 5 % ?", "Je peux augmenter Yanis ?"])("%s", async (q) =>
    expect((await dire(q)).titre).toBe("Augmenter un salarié"),
  );
  it("une personne et un montant : le coût se calcule", async () => {
    const b = await dire("Je veux augmenter Lou de 100 euros");
    expect(b.titre).toBe("Coût d'une augmentation");
    expect(plat(b.texte)).toContain("100,00 €");
  });
  it("un euro de l'heure pour tous", async () =>
    expect(plat((await dire("Augmentation de 1 euro de l'heure pour tout le monde")).texte)).toMatch(
      /^Pour chaque personne augmentée : .*151,67 €/,
    ));
  it("les heures de quelqu'un ne sont pas son salaire", async () =>
    expect((await dire("Les heures de Lou ont augmenté ?")).titre).not.toBe("Augmenter un salarié"));
  it("baisser ses prix", async () => {
    expect((await dire("Est-ce que je peux baisser mes prix ?")).titre).toBe("Baisser vos prix");
    expect((await dire("Si je baisse mes prix de 5 % ?")).titre).not.toBe("Baisser vos prix");
  });
  it("20 kilos de beurre", async () =>
    expect(plat((await dire("20 kilos de beurre ça me coûte combien")).texte)).toContain("20 kg : 200,00 € HT"));
});

describe("argent", () => {
  it("ce qui est déjà sorti, et non ce qui reste à payer", async () =>
    expect((await dire("Combien d'argent est sorti ce mois-ci ?")).titre).toBe("Argent sorti de la banque"));
  it("les rentrées de janvier sont à venir", async () =>
    expect((await dire("Qu'est-ce qui rentre comme argent en janvier ?")).portee).toContain("2027"));
  it("après les factures à payer, lequel en premier", async () =>
    expect((await dire("Je dois combien à mes fournisseurs ?", "et lequel en premier ?")).sujet).toBe("a_payer"));
  it("la nourriture, après la part des boissons", async () =>
    expect((await dire("Quelle part de mon chiffre vient des boissons ?", "et de la nourriture ?")).sujet).toBe("ca"));
  it("ce qu'on a jeté garde la semaine", async () =>
    expect((await dire("Combien de pertes cette semaine ?", "qu'est-ce qu'on a jeté le plus ?")).portee).toContain(
      "21",
    ));
  it("l'objectif en pourcentage", async () => {
    expect((await dire("Mon objectif du mois", "j'y suis à combien de pour cent ?")).texte).toMatch(
      /^\d+(?:,\d)? % de l'objectif/,
    );
  });
});
