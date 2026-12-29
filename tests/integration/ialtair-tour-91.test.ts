/** IA.LTAIR : questions neuves du tour 91 (C15-1112, C15-1133 à 1177, CA15-179). */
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
      rowHash: `tour91-${nom}-${n}`,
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
  T = await makeTenant("tour91");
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
    fingerprint: "tour91-1",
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

describe("IA.LTAIR : questions neuves, tour 91", () => {
  it("lit un buffet froid comme une vitrine (CA15-179)", async () => {
    for (const q of ["Le buffet froid est à 9", "Le bar à salades est à 9", "Le poisson est à 12 sur le buffet"]) {
      const b = await dire(q);
      expect([q, b.titre]).toEqual([q, "Température d'un appareil"]);
      expect(b.texte).toContain("hors limite");
    }
    expect((await dire("Le poulet est à 58 au buffet chaud")).texte).toContain("63 °C");
  });

  it.each([
    ["Un client me réclame 200 euros de dommages", "Un client réclame de l'argent ou menace d'un procès"],
    ["Un client menace de porter plainte", "Un client réclame de l'argent ou menace d'un procès"],
    ["Un client menace mon serveur", "Une personne violente"],
    ["Un client menace de me frapper", "Une personne violente"],
    ["Le livreur s'est trompé", "Une livraison qui n'est pas la bonne"],
    ["On m'a livré le mauvais produit", "Une livraison qui n'est pas la bonne"],
    ["Il y a une erreur dans la livraison", "Une livraison qui n'est pas la bonne"],
    ["Je peux mettre du poisson congelé sur la carte ?", "Servir un produit surgelé"],
    ["Est-ce que je peux servir du surgelé ?", "Servir un produit surgelé"],
    ["Je peux congeler du poisson ?", "Congeler un produit soi-même"],
    ["Mon lundi est vide, que faire ?", "Remplir un jour calme"],
    ["Comment remplir un jour creux ?", "Remplir un jour calme"],
    ["Combien je facture un traiteur de 40 personnes ?", "Le prix d'un groupe ou d'une privatisation"],
    ["Le contrôleur demande les relevés de température", "Lors d'un contrôle d'hygiène"],
    ["Le dossier pour un contrôle d'hygiène", "Lors d'un contrôle d'hygiène"],
    ["Où sont les relevés de température ?", "Retrouver les relevés de température"],
    ["Je peux fermer pour les fêtes sans payer l'équipe ?", "Fermer et payer l'équipe"],
    ["Dois-je payer mes salariés si je ferme ?", "Fermer et payer l'équipe"],
    ["Que se passe-t-il si je ne paye pas une facture ?", "Payer une facture en retard"],
    ["Un client ne paye pas sa facture", "Un client ne paie pas sa facture"],
    ["C'est quoi la différence entre marge brute et marge nette ?", "Marge brute et marge nette"],
    ["Combien m'a coûté Lou en novembre ?", "Salaire d'une personne"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });

  it("ne donne aucun total quand on ne sait pas de quoi il s'agit", async () => {
    for (const suite of [
      ["ça me coûte combien ?"],
      ["Trois tables ont annulé ce soir", "ça me coûte combien ?"],
      ["Qui est absent demain ?", "ça me coûte combien ?"],
    ]) {
      const b = await dire(...suite);
      expect([suite, b.titre, b.certitude]).toEqual([suite, "De quoi parlez-vous ?", "absente"]);
      expect(b.chiffres ?? []).toEqual([]);
    }
    expect((await dire("Planning de samedi", "et combien ça coûte ?")).titre).not.toBe("De quoi parlez-vous ?");
  });

  it("lit les achats, les pertes, le stock et les heures à donner", async () => {
    const beurre = await dire("Combien m'a coûté le beurre en décembre ?");
    expect([beurre.sujet, plat(beurre.texte)]).toEqual(["achats", expect.stringContaining("100,00 €")]);
    expect((await dire("Combien m'a coûté l'équipe en novembre ?")).sujet).toBe("personnel");
    expect((await dire("Combien on a perdu avec la casse ce mois-ci ?")).titre).toBe("Pertes et gaspillage");
    expect((await dire("Il me reste combien de beurre ?")).sujet).toBe("stock");
    expect((await dire("Valeur du stock en novembre")).texte).toContain("Je ne garde pas la valeur du stock");
    expect((await dire("Combien d'heures il me reste à donner samedi ?")).sujet).toBe("planning_propose");
  });

  it.each([
    [["Combien coûte l'électricité ?", "combien ça me coûte par an ?"], "Charges"],
    [["Mon food cost de novembre", "il devrait être à combien ?"], "Coût matière (food cost)"],
    [["Mon food cost de novembre", "comment y arriver ?"], "Faire baisser le coût des marchandises"],
    [["Quel est mon jour le plus faible ?", "qu'est-ce que je peux faire ce jour-là ?"], "Remplir un jour calme"],
    [["Je veux ouvrir le lundi", "ça vaut le coup ?"], "Ventes par jour de la semaine"],
    [["Je veux embaucher un apprenti", "il est payé combien ?"], "Embaucher un apprenti"],
    [["Je veux embaucher un apprenti", "il peut travailler le soir ?"], "Travail d'un apprenti le soir"],
    [["Mon loyer augmente en janvier", "c'est légal ?"], "Le loyer du restaurant augmente"],
    [["J'ai oublié de faire les relevés hier", "je peux les noter aujourd'hui ?"], "Un relevé oublié"],
    [["Tous les frigos ont été contrôlés ce matin ?", "lequel manque ?"], "Relevés de température aujourd'hui"],
    [["Le contrôleur demande les relevés", "je les trouve où ?"], "Retrouver les relevés de température"],
    [["Mon ticket moyen est trop bas", "comment l'augmenter ?"], "Faire monter le ticket moyen"],
    [
      ["Un client veut privatiser le restaurant", "combien je lui demande ?"],
      "Le prix d'un groupe ou d'une privatisation",
    ],
  ] as const)("garde le sujet : %j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });

  it("juge les heures d'un jour et corrige un sens faux", async () => {
    const b = await dire("Combien d'heures j'ai planifiées pour samedi ?", "c'est trop ?");
    expect(b.sujet).toBe("planning_propose");
    expect((await dire("Combien d'heures Lou a fait cette semaine ?", "c'est trop ?")).titre).toBe(
      "Durée maximale par semaine",
    );
    const sens = await dire("Mon CA du samedi 12 décembre", "pourquoi il a baissé ?");
    expect(sens.texte).toContain("En fait, ce chiffre a augmenté.");
  });
});
