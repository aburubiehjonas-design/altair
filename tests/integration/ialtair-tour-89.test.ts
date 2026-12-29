/** IA.LTAIR : questions neuves du tour 89 (C15-1095 à 1110, CA15-174, CA15-175). */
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
      rowHash: `tour89-${nom}-${n}`,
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
  T = await makeTenant("tour89");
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
    fingerprint: "tour89-1",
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

describe("IA.LTAIR : questions neuves, tour 89", () => {
  it("lit le nom d'un allergène comme le mot allergène (CA15-174)", async () => {
    for (const q of [
      "Un client dit qu'on n'a pas signalé le gluten",
      "On a oublié d'écrire les arachides sur le menu",
      "Le soja n'est pas indiqué sur la carte",
      "Il manque les noix sur l'affiche des allergènes",
    ])
      expect([q, (await dire(q)).titre]).toEqual([q, "Un allergène oublié sur la carte"]);
    // Une réaction passe toujours avant, et un achat oublié n'est pas un allergène oublié.
    expect((await dire("Un client a mangé du gluten pas signalé, il respire mal")).titre).toBe(
      "Une réaction allergique",
    );
    expect((await dire("J'ai oublié de commander le lait")).titre).not.toBe("Un allergène oublié sur la carte");
  });

  it("compte les restaurants et lit « à quel degré » (CA15-175)", async () => {
    expect((await dire("Combien de restaurants je gère ?")).titre).toBe("Vos restaurants");
    expect((await dire("À quel degré cuire un magret ?")).titre).toBe("Température de cuisson");
    expect((await dire("À quel degré cuire un poulet ?")).texte).toMatch(/^70 °C à cœur/);
  });

  it("écarte de la cuisine un salarié qui a de la fièvre ou qui vomit", async () => {
    for (const q of ["Un cuisinier est arrivé avec 39 de fièvre", "Un serveur a de la fièvre", "Un cuisinier vomit"]) {
      const r = await dire(q);
      expect([q, r.titre]).toEqual([q, "Un salarié malade en cuisine"]);
      expect(r.texte).toContain("appelez le 15");
    }
    expect((await dire("Un client vomit")).titre).not.toBe("Un salarié malade en cuisine");
  });

  it("garde le sujet de la question d'avant", async () => {
    for (const [avant, puis, titre] of [
      ["Est-ce que je peux payer mes fournisseurs vendredi ?", "et après il me reste combien ?", "Trésorerie"],
      ["On m'a livré 8 kilos au lieu de 10", "je fais quoi avec la facture ?", "Une facture qui ne correspond pas"],
      ["Quel est le salaire minimum d'un serveur ?", "et pour un apprenti ?", "Embaucher un apprenti"],
      ["Combien de contrôles HACCP ont été oubliés cette semaine ?", "lesquels ?", "Contrôles HACCP oubliés"],
      ["Mon food cost est à combien ?", "et l'objectif c'est quoi ?", "Coût matière (food cost)"],
      ["Combien on fait sur Uber Eats ?", "et combien ils me prennent ?", "Commission des plateformes"],
    ] as const)
      expect([puis, (await dire(avant, puis)).titre]).toEqual([puis, titre]);
    const retards = await dire("Combien de fois Lou a été en retard en décembre ?", "c'est plus que Yanis ?");
    expect(retards.sujet).toBe("retards");
    const seconde = await dire("Donne-moi trois idées pour gagner plus", "la deuxième, explique");
    expect(seconde.sujet).toBe("rentabilite");
  });

  it("chiffre une embauche à mi-temps avec la moitié du salaire", async () => {
    const q = "Si j'embauche un plongeur à 1800 euros brut ça me coûte combien ?";
    expect(plat((await dire(q)).texte)).toMatch(/1 800,00 €/);
    const moitie = await dire(q, "et à mi-temps ?");
    expect(moitie.titre).toBe("Coût d'une embauche");
    expect(plat(moitie.texte)).toMatch(/900,00 €/);
    expect(plat(moitie.texte)).not.toMatch(/1 800,00 €/);
  });

  it("répond à la question posée", async () => {
    for (const [q, titre] of [
      ["Je n'arrive pas à exporter la paie", "Préparer la fin de mois pour la comptable"],
      ["Comment exporter les heures pour le comptable ?", "Préparer la fin de mois pour la comptable"],
      ["Un avis dit que c'était froid", "Un avis qui se plaint"],
    ] as const)
      expect([q, (await dire(q)).titre]).toEqual([q, titre]);
    // « Mon » ratio reste celui du restaurant.
    expect((await dire("Mon ratio matière est bon ?")).titre).toBe("Coût matière");
  });
});
