/** IA.LTAIR : questions neuves du tour 88 (C15-1073 à 1094). */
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
      rowHash: `tour88-${nom}-${n}`,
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
  T = await makeTenant("tour88");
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
    fingerprint: "tour88-1",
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

describe("IA.LTAIR : questions neuves, tour 88", () => {
  it("simule un ticket moyen visé, et non une hausse de ce montant", async () => {
    const r = await dire("Si mon ticket moyen passe à 32 euros");
    expect(r.titre).toBe("Simulation");
    expect(plat(r.texte)).toContain("Un ticket moyen de 32,00 € TTC au lieu de");
    expect(plat(r.texte)).toContain("de moins par couvert");
    const suite = await dire("Je gagne combien par couvert ?", "et si je monte à 32 euros le ticket ?");
    expect(plat(suite.texte)).toContain("32,00 € TTC au lieu de");
    const haut = await dire("Si mon ticket moyen passe à 90 euros");
    expect(plat(haut.texte)).toContain("de plus par couvert");
    expect(haut.certitude).toBe("partielle");
    // « Augmente de 2 € » reste un supplément.
    expect(plat((await dire("Si mon ticket moyen augmente de 2 euros")).texte)).toContain("2,00 € de plus par couvert");
  });

  it("nomme le meilleur mois d'un produit et le service demandé", async () => {
    const cafe = await dire("Quel mois j'ai vendu le plus de café ?");
    expect(cafe.titre).toBe("Ventes par mois : café");
    expect(plat(cafe.points!.join(" "))).toMatch(/Meilleur mois : (?:07|08|10)\/2026, 620,00 € HT/);
    expect((await dire("Quels plats se vendent le midi ?")).titre).toBe("Produits les plus vendus le midi");
    const soir = await dire("Quels plats se vendent le midi ?", "et le soir ?");
    expect(soir.titre).toBe("Produits les plus vendus le soir");
    expect(soir.texte).toContain("Plat du soir");
  });

  it("départage deux mois, même après une comparaison", async () => {
    for (const qs of [
      ["Mai ou juin, lequel est le mieux ?"],
      ["Bilan de mai", "comparé à juin", "lequel est le mieux ?"],
      ["CA de mai", "et juin", "lequel est le mieux ?"],
    ])
      expect(plat((await dire(...qs)).texte)).toMatch(/^Le plus haut : juin 2026/);
    const b = await dire("Bilan de novembre", "par rapport à octobre");
    expect(plat(b.texte)).toContain("par rapport à octobre 2026");
  });

  it("garde le sujet de la question d'avant", async () => {
    for (const [avant, puis, titre] of [
      ["Combien coûte Yanis par mois ?", "il coûte plus que Lou ?", "Salaires par personne"],
      ["Lou est arrivée quand ?", "elle a combien de congés ?", "Congés payés restants"],
      ["Lou me demande une augmentation", "de 100 euros par mois ça me coûte combien ?", "Coût d'une augmentation"],
      ["Mes charges fixes", "et les variables ?", "Charges variables"],
      ["Mes charges variables", "et les fixes ?", "Charges fixes"],
      ["Je vais finir le mois à combien ?", "et avec 5 % de plus ?", "Simulation"],
      ["Combien d'additions hier ?", "la plus grosse ?", "Un ticket en particulier"],
      ["Je perds de l'argent où ?", "lequel je règle en premier ?", "Pistes de rentabilité"],
    ] as const)
      expect([puis, (await dire(avant, puis)).titre]).toEqual([puis, titre]);
    // Les deux sortes de charges portent sur le même mois.
    expect((await dire("Mes charges fixes", "et les variables ?")).portee).toContain("novembre 2026");
    const p = await dire("Prévision du Bistrot Essai pour la semaine prochaine", "c'est mieux que cette semaine ?");
    expect(p.texte).toContain("par rapport à cette semaine");
  });

  it("donne le coût du planning du jour demandé", async () => {
    for (const q of ["Mon planning de samedi coûte combien ?", "Coût du planning de samedi"]) {
      const r = await dire(q);
      expect([q, r.titre]).toEqual([q, "Masse salariale"]);
      expect(r.portee).toContain("26 décembre 2026");
    }
    expect((await dire("Coût du planning de la semaine")).titre).toBe("Coût du planning");
  });

  it("donne la règle du métier, le bon guide et les restaurants", async () => {
    for (const [q, titre] of [
      ["J'ai trouvé un œuf cassé dans la boîte, je garde les autres ?", "Un œuf cassé ou fêlé"],
      ["Un allergène a été oublié sur la carte", "Un allergène oublié sur la carte"],
      ["Le livreur est arrivé avec les frites décongelées", "Livraison trop chaude"],
      ["Comment je fais un inventaire ?", "Faire l'inventaire"],
      ["Comment lancer un inventaire ?", "Faire l'inventaire"],
      ["Qui n'a pas eu de week-end ce mois-ci ?", "Week-ends de repos par personne"],
      [
        "On a une fête de 40 personnes samedi, je prévois combien de personnel ?",
        "Nombre de personnes pour un service",
      ],
      ["Je commande quoi pour samedi ?", "Stock"],
    ] as const)
      expect([q, (await dire(q)).titre]).toEqual([q, titre]);
    const r = await dire("Combien j'ai de restaurants ?");
    expect(r.texte).toMatch(/Vous voyez \d restaurants dans ALTAIR/);
    expect(r.texte).toContain("Bistrot Essai");
    expect(r.texte).toContain("Cantine Essai");
  });

  it("donne une seule température de cuisson pour la volaille, le porc et la viande hachée (CA15-171)", async () => {
    for (const q of [
      "Quelle température à coeur pour le poulet ?",
      "Je cuis le porc à combien ?",
      "À combien doit être le cœur d'un steak haché ?",
      "Le client dit que son poulet est rosé",
      "La viande est rouge à cœur, je la sers ?",
    ]) {
      const r = await dire(q);
      expect([q, /70 °C/.test(r.texte), /65 °C/.test(r.texte)]).toEqual([q, true, false]);
      expect(JSON.stringify(r)).toContain("anses.fr");
    }
    // Une pièce entière garde son renvoi au plan de maîtrise sanitaire.
    expect((await dire("Un magret se sert à quelle température ?")).texte).toMatch(/^Je ne donne pas de température/);
  });

  it("ne change pas de sujet (CA15-172, CA15-173)", async () => {
    for (const [q, titre] of [
      ["Quel fournisseur je paie en premier ?", "Factures à payer"],
      ["Quel jour on n'a rien vendu ce mois-ci ?", "Jours sans vente"],
      ["Jours sans vente ce mois-ci", "Jours sans vente"],
      ["Accident de trajet, je garde son salaire ?", "Payer un salarié après un accident de trajet"],
      ["Le bidon de crème est ouvert depuis 5 jours", "Un produit ouvert depuis plusieurs jours"],
    ] as const)
      expect([q, (await dire(q)).titre]).toEqual([q, titre]);
    expect((await dire("Quel produit a doublé de prix ?")).sujet).toBe("hausses");
  });
});
