/** IA.LTAIR : questions neuves du tour 85 (C15-968 à 989). */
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
});
afterAll(async () => {
  await pool.end();
});

describe("le bon sujet, et non le voisin", () => {
  it.each([
    ["Combien j'ai fait de TTC en novembre ?", "Chiffre d'affaires"],
    ["Le café me rapporte combien par an ?", "Ventes : café"],
    ["Mon compte sera à combien fin janvier ?", "Trésorerie"],
    ["Les salaires partent quel jour ?", "Date des salaires"],
    ["Lou travaille quels jours cette semaine ?", "Horaires : Lou Fictif"],
    ["Quels jours travaille Lou la semaine prochaine ?", "Horaires : Lou Fictif"],
    ["Je peux attendre pour payer le boucher ?", "Délai pour payer un fournisseur"],
    ["Que disent les clients du service ?", "Avis qui parlent de « service »"],
    ["Si je vends mon café 3 euros au lieu de 2,50 ?", "Changer un prix : Café"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it.each([
    ["Mon serveur veut partir plus tôt", "Un salarié veut partir plus tôt"],
    ["Un extra pour samedi, je dois faire quoi ?", "Les papiers d'un extra"],
    ["Quelles démarches pour un nouveau salarié ?", "L'arrivée d'un nouveau salarié"],
    ["Le nouveau commence lundi, je prépare quoi ?", "L'arrivée d'un nouveau salarié"],
    ["Le frigo est tombé en panne cette nuit, je jette quoi ?", "Un appareil froid en panne"],
    ["Le livreur a déposé la marchandise dehors", "Une livraison restée dehors"],
    ["Un client menace de mettre un mauvais avis", "Un client menace de laisser un mauvais avis"],
    ["Je publie quoi sur Instagram ?", "Quoi publier"],
  ])("une règle utile : %s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
});

describe("la comparaison demandée", () => {
  it.each([
    "J'ai fait une bonne journée hier ?",
    "C'était une bonne journée hier ?",
    "Hier, c'était une bonne journée ?",
    "Hier c'était bien ?",
  ])("une bonne journée se juge face au même jour, une semaine avant : %s", async (q) =>
    expect(plat((await dire(q)).texte)).toMatch(/par rapport au \S+ 16\/12\/2026/),
  );
  it.each(["meilleure que la semaine d'avant ?", "c'est mieux que la semaine d'avant ?"])("après hier, %s", async (q) =>
    expect((await dire("Le CA d'hier", q)).portee).toContain("23 décembre 2026"),
  );
  it("des boissons en hausse ou en baisse", async () => {
    expect((await dire("Mes ventes de boissons ont baissé ?")).texte).toMatch(
      /par rapport|pas de ventes à comparer|ne range pas/,
    );
    for (const q of ["Part des boissons en novembre", "Combien font les boissons par rapport à la nourriture ?"])
      expect((await dire(q)).texte).not.toContain("par rapport");
  });
  it("gagner plus qu'en octobre", async () => {
    const b = await dire("Est-ce que je gagne plus qu'en octobre ?");
    expect(b.sujet).toBe("resultat");
    expect((await dire("Est-ce que je gagne plus que l'an dernier ?")).portee).toContain("janvier");
    expect(`${b.texte} ${(b.points ?? []).join(" ")}`).toContain("octobre");
  });
});

describe("les jours d'une personne se comptent", () => {
  it.each([
    "Combien de samedis Lou a travaillé ?",
    "Combien de samedis a travaillé Lou ?",
    "Lou a travaillé combien de samedis ?",
    "Lou a fait combien de samedis cette année ?",
  ])("les mêmes jours, dans tous les ordres : %s", async (q) => {
    const b = await dire(q);
    expect(b.titre).toBe("Samedis travaillés");
    expect(plat(b.texte)).toMatch(/^Lou \S+ : 1 samedi sur \d+ jours? travaillés? connus?/);
  });
});

describe("la conversation continue", () => {
  it("un frigo trop chaud, puis je jette tout", async () =>
    expect((await dire("La chambre froide est à 7", "je jette tout ?")).titre).toBe(
      "Que jeter après un frigo trop chaud",
    ));
  it("les factures en retard, puis le total", async () =>
    expect((await dire("Quelles factures sont en retard ?", "ça fait combien en tout ?")).sujet).toBe("a_payer"));
});

describe("les remarques de la relecture du tour 84 (CA15-162 à 164)", () => {
  it("une prime en net ne se lit pas en brut", async () => {
    const b = await dire("Prime exceptionnelle de 300 € nets à Lou");
    expect(plat(b.texte)).toMatch(/^300,00 € nets coûtent plus/);
    expect(b.texte).not.toContain("300,00 € brut");
  });
  it("une prime pour toute l'équipe", async () =>
    expect(plat((await dire("Prime de fin d'année de 100 euros pour toute l'équipe")).texte)).toMatch(
      /^Pour chaque personne qui la reçoit : /,
    ));
  it.each(["Combien coûte une augmentation de 10 % pour tout le monde ?", "Si j'augmente les salaires de 10 % ?"])(
    "un pourcentage pour tous : %s",
    async (q) =>
      expect(plat((await dire(q)).texte)).toMatch(/^Environ 500,00 € de plus par mois, soit 6 000,00 € sur un an/),
  );
  it("mes prix ne sont pas des salaires", async () =>
    expect((await dire("Si j'augmente mes prix de 10 % ?")).titre).toBe("Simulation"));
  it.each([
    ["Combien est rentré sur le compte en novembre ?", "Argent reçu en banque"],
    ["Le steak est trop cru", "Une viande de bœuf ou d'agneau trop crue"],
    ["Un client renvoie son plat", "Un client n'aime pas son plat"],
    ["Le beurre est resté dehors toute la nuit", "Un produit laitier resté hors du froid"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it.each([
    "Un poulet pas assez cuit renvoyé par un client, je fais quoi ?",
    "Un client m'a renvoyé son poulet cru",
    "Un client renvoie son burger pas cuit",
  ])("la viande crue passe avant le plat renvoyé (CA15-165) : %s", async (q) => {
    const b = await dire(q);
    expect(b.titre).not.toBe("Un client n'aime pas son plat");
    expect(b.texte).toMatch(/65 °C|70 °C/);
  });
  it.each(["Le poulet est trop cru", "Le steak haché est trop cru"])("jamais servi rosé : %s", async (q) =>
    expect((await dire(q)).titre).not.toBe("Une viande de bœuf ou d'agneau trop crue"),
  );
  it("l'octobre d'avant", async () =>
    expect((await dire("Novembre était mieux que le novembre d'avant ?")).texte).toContain("novembre 2025"));
});
