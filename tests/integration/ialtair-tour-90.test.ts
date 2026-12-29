/** IA.LTAIR : questions neuves du tour 90 (C15-1113 à 1132, CA15-176 à 178, C15-1069, 1070 et 1111). */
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
      rowHash: `tour90-${nom}-${n}`,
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
  T = await makeTenant("tour90");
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
    fingerprint: "tour90-1",
    createdBy: T.userId,
  });
  await createExpense(T.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer fictif",
    periodStart: "2025-01-01",
    periodEnd: "2025-12-31",
    amountHt: "12000",
    vatRate: "20",
    dataStatus: "real_unvalidated",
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

describe("IA.LTAIR : questions neuves, tour 90", () => {
  it("donne les numéros d'urgence quand on demande qui appeler (CA15-177)", async () => {
    for (const [q, titre] of [
      ["Un client est tombé, qui appeler ?", "Un client blessé"],
      ["Une cliente a glissé, qui je dois appeler", "Un client blessé"],
      ["Un cuisinier est tombé, qui appeler ?", "Accident au travail"],
      ["Un client est tombé, j'appelle qui ?", "Un client blessé"],
      ["Une serveuse a chuté, qui prévenir ?", "Accident au travail"],
      ["Un cuisinier est tombé, quel numéro appeler ?", "Accident au travail"],
    ] as const) {
      const b = await dire(q);
      expect([q, b.titre]).toEqual([q, titre]);
      expect(b.texte).toContain("le 15, le 18 ou le 112");
    }
    expect((await dire("Un cuisinier s'est ébouillanté, qui appeler ?")).titre).toBe("Une brûlure");
    expect((await dire("Un client est tombé amoureux de la serveuse")).titre).not.toBe("Un client blessé");
  });

  it("applique 63 °C à un plat tenu au chaud, 70 °C à une cuisson (CA15-176)", async () => {
    for (const q of ["Le poulet est à 58 au buffet chaud", "Le riz est à 60 au passe", "Mon plat est à 58 au buffet"]) {
      const b = await dire(q);
      expect([q, b.titre]).toEqual([q, "Température d'un plat chaud"]);
      expect(b.texte).toContain("il faut 63 °C au moins");
    }
    expect((await dire("Le poulet est à 65 sur le buffet")).texte).toContain("au-dessus du minimum de 63 °C");
    expect((await dire("Le poulet est à 58")).texte).toContain("70 °C à cœur");
    expect((await dire("Le poulet cru est à 65 sur le buffet")).texte ?? "").not.toContain("au-dessus du minimum");
  });

  it("date une panne signalée (CA15-178)", async () => {
    const b = await dire("Depuis quand le frigo est en panne ?");
    expect([b.titre, b.texte.includes("10/12/2026")]).toEqual(["Panne en cours", true]);
    const four = await dire("Le four est en panne depuis quand ?");
    expect([four.titre, four.certitude]).toEqual(["Date d'une panne", "absente"]);
  });

  it("classe les trimestres par résultat et garde l'année dite", async () => {
    const r = await dire("Le trimestre le moins rentable");
    expect([r.sujet, r.titre]).toEqual(["resultat", "Résultat estimé, trimestre par trimestre"]);
    expect((await dire("Le trimestre le plus rentable en 2025")).texte).toContain("2025");
    expect((await dire("Le meilleur trimestre en 2025")).texte).toMatch(/Le meilleur : \d(?:er|e) trimestre 2025/);
    expect((await dire("Mes ventes de novembre en 2025")).texte).toContain("novembre 2025");
  });

  it("dit que les postes ne sont pas jugés à part (C15-1069)", async () => {
    const b = await dire("J'ai pas assez de monde en cuisine demain");
    expect(b.texte).toContain("je ne sais pas juger « cuisine » à part");
    expect(b.texte).not.toContain("Oui :");
  });

  it("lit les charges, le personnel et le prix d'un produit", async () => {
    expect((await dire("Quelle est ma charge la plus lourde ?")).sujet).toBe("charges");
    expect((await dire("Combien coûte le personnel en novembre ?")).titre).toBe("Masse salariale");
    const cafe = "Je veux augmenter le café de 20 centimes";
    expect((await dire(cafe)).titre).toBe("Changer un prix : Café");
    expect(plat((await dire(cafe, "ça me rapporte combien par an ?")).texte)).toMatch(
      /environ [\d ]+,\d\d € HT par an/,
    );
    expect(plat((await dire(cafe)).texte)).not.toContain("par an");
  });

  it("donne la bonne règle pour une livraison, une paie et des congés", async () => {
    expect((await dire("Le pain est arrivé en retard ce matin")).titre).toBe("Une livraison arrivée en retard");
    expect((await dire("Lou est arrivé en retard ce matin")).sujet).toBe("retards");
    expect((await dire("Ma paie est fausse ce mois-ci")).titre).toBe("Une erreur sur une fiche de paie");
    expect((await dire("Yanis veut poser sa semaine en février")).titre).toBe("Congés payés restants");
    expect((await dire("Le four n'est pas assez chaud")).titre).toBe("Un appareil de cuisine en panne");
    expect((await dire("Quel mois j'ai le plus embauché ?")).certitude).toBe("absente");
  });

  it("compare un chiffre à juger et une même date", async () => {
    expect((await dire("Mon chiffre est bon ce mois-ci ?")).texte).toContain("par rapport à un an avant");
    expect((await dire("Mon chiffre d'hier est bon ?")).titre).toContain("face à d'habitude");
    expect((await dire("Mon meilleur 14 juillet")).texte).toContain("14/07/2025");
  });

  it("garde le sujet à la question suivante", async () => {
    const sans = await dire("Est-ce que le mardi vaut le coup d'ouvrir ?", "et sans le personnel ?");
    expect(sans.titre).toBe("Ventes par jour de la semaine");
    expect((await dire("Combien j'ai gagné hier ?", "et avant-hier ?", "pourquoi cette différence ?")).texte).toContain(
      "par rapport à hier",
    );
    expect((await dire("La caisse ne correspond pas aux ventes", "il manque combien ?")).titre).toBe(
      "Compte de la caisse",
    );
    expect((await dire("Je veux licencier un cuisinier", "ça me coûte combien ?")).titre).toBe("Fin de contrat");
    expect((await dire("Qui a le plus d'heures sup ?", "je lui paye combien en plus ?")).titre).toBe(
      "Heures supplémentaires",
    );
    const contenu = await dire("C'est quand la prochaine livraison ?", "elle contient quoi ?");
    expect(contenu.sujet).toBe("livraisons");
    expect((await dire("Le prix du beurre a augmenté ?", "chez qui il est moins cher ?")).titre).toContain("beurre");
    expect((await dire("Combien j'ai de CDD en ce moment ?", "quand finissent-ils ?")).sujet).toBe("equipe_jour");
  });
});
