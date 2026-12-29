/** IA.LTAIR : questions neuves du tour 82 (CA15-153, C15-913 à 936). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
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
      rowHash: `tour82-${nom}-${n}`,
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
  T = await makeTenant("Tour82");
  const est = await adresse(T, "Bistrot Essai", ventes);
  // Un second restaurant, plus petit, avec un café offert.
  await adresse(T, "Cantine Essai", [
    ["2026-11-10", "80.00", "Midi", 2, "Formule midi"],
    ["2026-12-10", "90.00", "Midi", 2, "Formule midi"],
    ["2026-12-10", "0.00", "Midi", null, "Café gourmand offert"],
  ]);
  await db.insert(schema.reviews).values({
    organizationId: T.org.id,
    establishmentId: est,
    source: "google",
    reviewedOn: "2026-12-20",
    rating: 5,
    text: "Parfait.",
    fingerprint: "tour82-1",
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
  it.each(["Le poulet a passé la nuit dehors", "La soupe a passé la journée dehors"])("%s", async (q) =>
    expect((await dire(q)).texte).toMatch(/^Jetez-le\./),
  );
  it("un rôti gardé au frigo n'est pas à jeter", async () =>
    expect((await dire("Le rôti a passé la nuit au frigo")).texte).not.toMatch(/^Jetez-le/));
  it("une livraison laissée dehors", async () =>
    expect((await dire("La livraison est restée dehors toute la nuit")).titre).toBe("Une livraison restée dehors"));
  it("un serveur resté dehors n'est pas un plat", async () =>
    expect((await dire("Mon serveur est resté dehors 3 heures")).titre).not.toBe("Un plat hors du froid"));
  it("les relevés oubliés, et non ceux qui sont faits", async () =>
    expect((await dire("Quelles températures n'ont pas été relevées hier ?")).titre).toBe("Contrôles HACCP oubliés"));
});

describe("un produit et son prix", () => {
  it.each(["Le beurre est à combien ?", "Combien vaut le beurre ?", "Il est à combien le beurre ?"])("%s", async (q) =>
    expect((await dire(q)).texte).toContain("Beurre doux : dernier achat à 10,00"),
  );
  it.each([
    ["Combien coûtent 5 kg de beurre ?", "5 kg : 50,00 € HT"],
    ["J'ai jeté 2,5 kilos de beurre, ça fait combien ?", "2,5 kg : 25,00 € HT"],
  ])("%s", async (q, attendu) => expect(plat((await dire(q)).texte)).toContain(attendu));
  it("une perte mène à la page des pertes", async () =>
    expect((await dire("J'ai jeté 5 kg de beurre, ça fait combien ?")).liens?.map((l) => l.href)).toContain(
      "/stocks/pertes",
    ));
  it("une autre unité ne se convertit pas", async () => {
    const b = await dire("Combien coûtent 3 litres de beurre ?");
    expect(b.texte).toContain("Je ne peux pas convertir");
    expect(b.certitude).toBe("partielle");
  });
  it("puis pour douze kilos", async () =>
    expect(plat((await dire("Prix du beurre", "et pour 12 kilos ?")).texte)).toContain("12 kg : 120,00 € HT"));
  it("le loyer, la marge et le frigo ne sont pas des produits", async () => {
    for (const q of ["Mon loyer est à combien ?", "La marge est à combien ?", "Le frigo est à combien ?"])
      expect((await dire(q)).sujet).not.toBe("prix_produit");
  });
  it("un stock ne dit pas combien de temps il dure", async () =>
    expect((await dire("Stock de beurre", "j'en ai pour combien de temps ?")).texte).toContain(
      "Je ne calcule pas combien de temps",
    ));
});

describe("ventes", () => {
  it("le meilleur week-end de l'année", async () => {
    const b = await dire("Quel a été mon meilleur week-end de l'année ?");
    expect(b.titre).toBe("Meilleurs week-ends");
    // Samedi 12 décembre : 900 + 300 + 20 ; dimanche : 100 + 200 + 20.
    expect(plat(b.texte)).toContain("samedi 12/12/2026 et dimanche 13/12/2026, 1 540,00 € HT");
  });
  it("le pire week-end de l'année est en février", async () => {
    const b = await dire("Mon pire week-end de 2026");
    expect(b.titre).toBe("Week-ends les plus faibles");
    expect(b.texte).toContain("/02/2026");
  });
  it("les trois meilleurs, dans l'ordre", async () =>
    expect((await dire("Mes trois meilleurs week-ends de juin")).texte).toMatch(/^Dans l'ordre : samedi/));
  it.each(["Quel restaurant marche le moins bien ?", "Quel restaurant a le moins vendu en novembre ?"])(
    "%s",
    async (q) => expect((await dire(q)).texte).toMatch(/^Cantine Essai vend le moins/),
  );
  it("et le moins bien ? de combien ?", async () => {
    const suite = ["Lequel de mes restaurants marche le mieux ?", "et le moins bien ?", "de combien ?"];
    expect((await dire(suite[0]!)).texte).toMatch(/^Bistrot Essai vend le plus/);
    expect((await dire(...suite.slice(0, 2))).texte).toMatch(/^Cantine Essai vend le moins/);
    expect((await dire(...suite)).texte).toMatch(/^Cantine Essai vend le moins/);
  });
  it("un café offert n'est pas une meilleure vente", async () =>
    expect((await dire("Mes 5 plats les plus vendus")).texte).not.toContain("offert"));
  it("en quantité, la phrase donne des quantités", async () =>
    expect((await dire("Mes 3 plats les plus vendus en quantité")).texte).toMatch(/^Dans l'ordre : [^€]*\./));
  it("combien de différence avec l'année d'avant", async () => {
    const b = await dire("Mon chiffre d'octobre", "et celui de l'année d'avant ?", "ça fait combien de différence ?");
    expect(b.texte).toContain("par rapport à octobre 2026");
    expect(b.texte).not.toContain("Je n'ai pas su");
  });
});

describe("équipe et argent", () => {
  it("une augmentation, par an", async () => {
    const b = await dire("Mon chef veut une augmentation de 200 euros, ça me coûte combien par an ?");
    expect(b.titre).toBe("Coût d'une augmentation");
    expect(plat(b.texte)).toContain("2 400,00 € brut");
  });
  it.each([
    ["Combien coûte une augmentation de 50 euros ?", /50,00 € brut par mois/],
    ["Si j'augmente tout le monde de 100 euros, ça coûte combien ?", /^Pour chaque personne augmentée/],
  ])("%s", async (q, attendu) => expect(plat((await dire(q)).texte)).toMatch(attendu));
  it("le loyer ou un prix qui augmente n'est pas un salaire", async () => {
    for (const q of ["Le loyer augmente de 200 euros, ça coûte combien ?", "Si j'augmente mes prix de 5 % ?"])
      expect((await dire(q)).titre).not.toBe("Coût d'une augmentation");
  });
  it("le coût d'une heure de serveur", async () =>
    expect((await dire("Combien coûte un serveur à l'heure charges comprises ?")).titre).toBe(
      "Coût d'une heure de travail",
    ));
  it("le poste à embaucher est repris", async () =>
    expect((await dire("Est-ce que je peux embaucher un commis ?")).texte).toMatch(
      /^Je ne peux pas dire oui ou non .*commis/,
    ));
  it("pourquoi c'est plus haut, d'un mois à l'autre", async () =>
    expect(
      (await dire("Combien de salaires en novembre ?", "et en octobre ?", "pourquoi c'est plus haut ?")).titre,
    ).toBe("Masse salariale"));
  it("les congés d'une personne, puis d'une autre", async () => {
    const suite = ["Yanis est en congé quand ?", "il lui reste combien de jours ?", "et Lou ?"];
    expect((await dire(...suite.slice(0, 2))).texte).toMatch(/^Yanis .*restants/);
    expect((await dire(...suite)).texte).toMatch(/^Lou .*restants/);
  });
  it.each(["Il me reste combien de jours pour déposer la TVA ?", "Il me reste combien de temps avant la TVA ?"])(
    "%s",
    async (q) => expect((await dire(q)).sujet).toBe("echeances"),
  );
  it("un fournisseur payé deux fois", async () =>
    expect((await dire("J'ai payé deux fois le même fournisseur ?")).titre).toBe("Factures en double"));
});

describe("avis", () => {
  it("le dernier, puis la réponse", async () => {
    expect((await dire("Mes avis Google", "le dernier dit quoi ?")).texte).toMatch(/^Le dernier avis : 5 sur 5/);
    expect((await dire("Mes avis Google", "le dernier dit quoi ?", "je réponds quoi ?")).titre).toBe(
      "Répondre à un avis client",
    );
  });
  it("répondre à un avis positif n'est pas l'envoi groupé", async () =>
    expect((await dire("Comment répondre à un avis positif ?")).titre).toBe("Répondre à un avis client"));
});
