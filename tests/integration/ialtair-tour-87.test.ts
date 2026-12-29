/** IA.LTAIR : questions neuves du tour 87 (C15-1021 à 1068, CA15-169, CA15-170). */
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
      rowHash: `tour87-${nom}-${n}`,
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
  T = await makeTenant("tour87");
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
    fingerprint: "tour87-1",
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

describe("IA.LTAIR : questions neuves, tour 87", () => {
  it("compare un jour à ses huit mêmes jours d'avant, sans inventer la cause", async () => {
    const samedi = await dire("Pourquoi samedi était si calme ?");
    expect(samedi.titre).toBe("Votre samedi face à d'habitude");
    expect(plat(samedi.texte)).toContain(
      "420,00 € HT le samedi 19/12/2026, soit 19,2 % de moins qu'un samedi habituel",
    );
    expect(plat(samedi.texte)).toContain("520,00 € HT en moyenne sur 8 jours");
    expect(samedi.aSavoir?.join(" ")).toContain("Je ne connais pas les autres causes");
    const lundi = await dire("Mon chiffre de la semaine dernière", "c'est normal que lundi soit si bas ?");
    expect(plat(lundi.texte)).toContain("le lundi 21/12/2026, comme un lundi habituel");
    expect((await dire("Est-ce que lundi a été un bon lundi ?")).titre).toBe("Votre lundi face à d'habitude");
    expect((await dire("Pourquoi samedi était si calme ?", "et mardi ?")).titre).toBe("Votre mardi face à d'habitude");
    // Sans jour plus ancien, rien à comparer ; et une habitude n'est pas un jour précis.
    expect((await dire("Combien je fais un samedi normal ?")).titre).not.toContain("face à d'habitude");
    expect((await dire("C'est normal samedi soir ?")).certitude).toBe("partielle");
  });

  it("garde le sujet de la question d'avant", async () => {
    for (const [avant, puis, titre] of [
      ["Combien j'ai de salariés ?", "et ça me coûte combien par mois ?", "Masse salariale"],
      ["Combien de factures j'ai reçues cette semaine ?", "il en manque ?", "Factures manquantes"],
      ["Est-ce que je dois de l'argent à quelqu'un ?", "à qui en premier ?", "Factures à payer"],
      ["J'ai combien d'avis à répondre ?", "tu peux y répondre ?", "Je ne fais aucune action à votre place"],
      ["Combien de remises ce mois-ci ?", "qui en fait le plus ?", "Remises par personne"],
      ["Explique-moi la marge brute", "et la mienne ?", "Marge brute"],
      ["Je peux recongeler de la viande ?", "et du pain ?", "Recongeler un produit"],
      [
        "La température du poisson à la livraison c'est combien ?",
        "et si c'est 5 degrés ?",
        "Température d'un produit",
      ],
      ["Le frigo du bar affiche 11", "je peux garder les yaourts ?", "Température d'un produit"],
      ["Combien de temps pour refroidir un plat ?", "et après je le garde combien de temps ?", "Conserver un produit"],
      ["Tous mes salariés ont un contrat signé ?", "qui n'en a pas ?", "Salariés sans contrat"],
      ["Un client dit avoir trouvé un cheveu", "je lui offre quoi ?", "Rembourser un client"],
      ["Combien il me reste ce mois-ci ?", "après avoir payé tout le monde ?", "Résultat estimé"],
    ] as const)
      expect([puis, (await dire(avant, puis)).titre]).toEqual([puis, titre]);
  });

  it("reprend la personne, le jour et le fournisseur", async () => {
    const lou = await dire("Qui est disponible dimanche ?", "Lou peut venir ?");
    expect(lou.titre).toContain("Lou");
    expect(lou.portee).toContain("27 décembre");
    const sup = await dire("Combien d'heures a fait Lou la semaine dernière ?", "elle a droit à des heures sup ?");
    expect(sup.titre).toBe("Heures supplémentaires");
    expect(sup.texte).not.toContain("En HCR");
    expect(
      plat((await dire("Combien m'a coûté la crèmerie cette année ?", "c'est plus que la boucherie ?")).texte),
    ).toContain("300,00 €");
    const total = await dire("Combien de clients sont venus hier midi ?", "total ?");
    expect(total.texte).toContain("9 couverts");
    const arrivees = await dire("Qui travaille samedi ?", "à quelle heure ils arrivent ?");
    expect(arrivees.titre).toBe("Qui travaille");
    expect(arrivees.portee).toContain("26 décembre");
    expect(await poser("Donne-moi un résumé de la semaine", "plus court")).toHaveLength(1);
  });

  it("chiffre ce qui peut l'être et dit ce qui manque", async () => {
    const menu = await dire("Je fais un menu à 25 euros, je gagne combien ?");
    expect(plat(menu.texte)).toContain("22,73 € HT");
    expect(menu.texte).toContain("Il me manque le coût des produits");
    expect((await dire("Est-ce que je suis rentable ?", "et si je baisse le personnel de 5 % ?")).titre).toContain(
      "−5 %",
    );
    expect((await dire("Combien de jours sans vente ce mois-ci ?")).titre).toBe("Jours sans vente");
    expect((await dire("Quel est mon produit le plus rentable ?")).titre).toBe("Rentabilité des plats");
    expect((await dire("Mon comptable me demande mes chiffres de novembre")).titre).toBe("Compte rendu");
    expect((await dire("Est-ce que je paie trop de taxes ?")).titre).toContain("Impôt");
    expect((await dire("Je peux me verser combien de salaire ?")).titre).toBe("Votre rémunération");
    expect((await dire("Mes extras me coûtent combien ?")).titre).toBe("Coût d'un extra");
    expect((await dire("J'ai besoin d'embaucher ?")).texte).toContain("Je ne peux pas dire oui ou non");
    expect((await dire("Le prix du beurre a doublé")).titre).toBe("Prix : beurre");
    expect((await dire("Trouve mes contrats qui finissent bientôt")).titre).toBe("Contrats de l'équipe");
  });

  it("donne la règle du métier", async () => {
    for (const [q, titre] of [
      ["Le lait est ouvert depuis combien de temps ?", "Depuis quand un produit est ouvert"],
      ["Le gaz ne marche plus", "Plus de gaz en cuisine"],
      ["La facture ne correspond pas à la livraison", "Une facture qui ne correspond pas"],
      ["Je n'ai pas reçu ma facture d'électricité", "Une facture que vous n'avez pas reçue"],
      ["Ma réserve est pleine, je commande quand même ?", "Une réserve déjà pleine"],
      ["Au secours", "Besoin d'aide tout de suite"],
      ["accident du travail, je maintiens le salaire ?", "Payer un salarié en arrêt maladie"],
      ["accident du travail en cuisine, je fais quoi ?", "Accident au travail"],
      ["combien je paie un salarié malade depuis 2 ans dans la boîte ?", "Payer un salarié en arrêt maladie"],
      ["maladie pendant les congés, il récupère ses jours ?", "Des congés pendant un arrêt maladie"],
    ] as const)
      expect([q, (await dire(q)).titre]).toEqual([q, titre]);
    expect((await dire("La température du poisson à la livraison c'est combien ?")).texte).toContain("2 °C au plus");
  });

  it("casse de vaisselle : jamais la note des avis, même sans le guide (CA15-166)", async () => {
    const q = "on a cassé 6 assiettes, je le note où ?";
    expect((await dire(q)).titre).toBe("Déclarer une perte ou une casse");
    for (const v of [
      { ...vue, guides: async () => [] },
      { ...vue, view: viewOf({ modulePacks: ["haccp"] }) },
    ]) {
      const r = await repondre(T.ctx, q, v as Vue, null, new Date("2026-12-24T11:00:00Z"));
      expect(r.blocs[0]!.sujet).not.toBe("avis");
    }
  });
});
