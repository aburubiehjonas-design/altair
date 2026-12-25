/** IA.LTAIR : limites posées sur un service, un mois, les achats ou la carte. Montants attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveServicePeriod } from "@/lib/services/finance/sales-settings";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string, ctx = A.ctx) => {
  const b = (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: plat(b.texte), titre: plat(b.titre), cases: (b.tableau?.lignes ?? []).map((l) => l.map(plat)) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Seuils");
  B = await makeTenant("Voisin");
  const companyId = (await createCompany(A.ctx, { legalName: "Seuils SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Martin" })).id;
  await saveServicePeriod(A.ctx, establishmentId, { name: "Midi", start: "11:00", end: "16:00" });
  await saveServicePeriod(A.ctx, establishmentId, { name: "Soir", start: "18:00", end: "23:30" });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "seuils",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-10-01",
      periodTo: "2026-11-30",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  const lignes = [];
  // Novembre : midi 400 € (service écrit), soir 1 000 € déduit de l'heure, 2 000 € le samedi 7. Octobre : 10 jours où
  // 500 € du soir s'ajoutent à 300 € sans service ni heure.
  for (let jour = "2026-10-22"; jour <= "2026-11-30"; jour = addDaysIso(jour, 1)) {
    const novembre = jour >= "2026-11-01";
    const ventes = novembre
      ? ([
          ["Midi", null, "Plat du jour", "Cuisine", 400, 20, "20"],
          [null, "20:15:00", "Côte de bœuf", "Cuisine", jour === "2026-11-07" ? 2000 : 1000, 40, "40"],
        ] as const)
      : ([
          ["Soir", null, "Tarte au citron", "Desserts", 500, 25, "50"],
          [null, null, "Limonade", "Boissons sans alcool", 300, 5, "60"],
        ] as const);
    for (const [i, [service, soldTime, product, category, ht, covers, quantity]] of ventes.entries())
      lignes.push({
        organizationId: A.ctx.organizationId,
        establishmentId,
        batchId: batch!.id,
        businessDate: jour,
        ticketRef: `T${jour}-${i}`,
        formatVersion: 2,
        service,
        soldTime,
        product,
        category,
        quantity,
        amountHt: `${ht}.00`,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: `${ht}.00`,
        covers,
        rowHash: `seuils-${jour}-${i}`,
      });
  }
  await db.insert(schema.salesEntries).values(lignes);
  const supplierId = (await createSupplier(A.ctx, { name: "Crèmerie des Tests" })).id;
  for (const [n, invoiceDate, prix] of [
    [1, "2026-11-10", "9000"],
    [2, "2026-11-10", "3000"],
    [3, "2026-11-17", "800"],
  ] as const)
    await createInvoice(A.ctx, {
      establishmentId,
      supplierId,
      invoiceNumber: `S-${n}`,
      invoiceDate,
      lines: [
        { label: "Beurre", quantity: "1", unit: "kg", unitPriceHt: prix, vatRate: "5,5", category: "food" },
      ] as never,
    });
});
afterAll(async () => {
  await pool.end();
});

describe("midis et soirs", () => {
  it.each([
    ["combien de soirs à plus de 1500 € en novembre", "1 soir sur 30 à plus de 1 500,00 € HT."],
    ["les samedis soirs au-dessus de 1200 € en novembre", "1 samedi soir sur 4 à plus de 1 200,00 € HT."],
    ["midis à moins de 500 € en novembre", "30 midis sur 30 à moins de 500,00 € HT."],
    ["combien de jours à plus de 1500 € le soir en novembre", "1 soir sur 30 à plus de 1 500,00 € HT."],
    ["combien de soirs à plus de 30 couverts en novembre", "30 soirs sur 30 à plus de 30 couverts."],
    ["le dernier soir à plus de 1500 €", "Le dernier : samedi 07/11/2026."],
    ["le meilleur soir de novembre", "Le soir le plus fort : samedi 07/11/2026, 2 000,00 € HT."],
    ["le pire midi de novembre", "400,00 € HT"],
  ])("« %s »", async (q, attendu) => {
    const b = await un(q);
    expect(b.texte).toContain(attendu);
    if (/novembre/.test(q)) expect(b.certitude).toBe("sure");
  });

  it("ne tranche pas quand des ventes n'ont pas leur heure", async () => {
    // 500 € sûrs, 800 € au plus : au-dessus de 400 oui, de 900 non, de 600 on ne sait pas.
    expect((await un("combien de soirs à plus de 400 € en octobre")).texte).toBe(
      "10 soirs sur 10 à plus de 400,00 € HT.",
    );
    expect((await un("combien de soirs à plus de 900 € en octobre")).texte).toBe(
      "Aucun soir sur 10 à plus de 900,00 € HT.",
    );
    const b = await un("combien de soirs à plus de 600 € en octobre");
    expect(b.texte).toContain("Je ne peux pas le dire");
    expect(b.certitude).toBe("absente");
    // En dessous de 700 € : 500 € connus, mais peut-être 800 €.
    expect((await un("combien de soirs à moins de 700 € en octobre")).certitude).toBe("absente");
    expect((await un("le meilleur soir d'octobre")).certitude).toBe("partielle");
  });
});

describe("mois, achats et carte", () => {
  it("compte les jours et les mois au-delà d'un montant d'achats", async () => {
    const b = await un("combien de jours à plus de 5000 € d'achats en novembre");
    expect(b.texte).toBe("1 jour sur 2 avec des achats de plus de 5 000,00 € HT.");
    expect(b.cases).toEqual([["mardi 10/11/2026", "12 000,00 €", "2"]]);
    expect((await un("mois à plus de 10 000 € d'achats")).texte).toBe(
      "1 mois sur 1 avec des achats de plus de 10 000,00 € HT.",
    );
  });

  it("compare chaque mois fini à une part du CA", async () => {
    // Novembre : 12 800 € de marchandises pour 43 000 € de ventes, soit 29,8 %.
    const b = await un("quels mois le coût matière a dépassé 25 %");
    expect(b.titre).toBe("Mois avec un coût matière de plus de 25 %");
    expect(b.cases).toContainEqual(["novembre 2026", "12 800,00 €", "29,8 %"]);
    // Octobre n'a pas de facture d'achat, novembre pas de salaire : aucun n'est annoncé rentable.
    const r = await un("combien de mois rentables");
    expect(r.sujet).toBe("resultat");
    expect(r.cases).toEqual([]);
    expect(r.certitude).toBe("absente");
    expect((await un("combien de mois en perte")).titre).toBe("Mois en perte");
  });

  it("trie la carte par prix encaissé", async () => {
    expect((await un("produits à plus de 20 € en novembre")).cases.map(([n, p]) => [n, p])).toEqual([
      ["Côte de bœuf", "25,83 €"],
    ]);
    expect((await un("desserts à plus de 8 € en octobre")).cases.map(([n, p]) => [n, p])).toEqual([
      ["Tarte au citron", "10,00 €"],
    ]);
    expect((await un("desserts à plus de 8 € en novembre")).certitude).toBe("absente");
  });

  it("dit ce qui est vendu sans fiche technique", async () => {
    const b = await un("ventes sans fiche technique en octobre");
    expect(b.texte).toBe("2 produits vendus n'ont pas de fiche technique avec un coût, pour 8 000,00 € HT de ventes.");
  });

  it("calcule ce que valent des points de masse salariale", async () => {
    // Novembre : 43 000 € de ventes, donc 860 € pour 2 points.
    const b = await un("si je baisse la masse salariale de 2 points je gagne combien");
    expect(b.titre).toBe("Masse salariale : 2 points de moins");
    expect(b.texte).toContain("860,00 € de résultat en plus");
    expect(b.certitude).toBe("partielle");
  });

  it("sépare le panier du midi de celui du soir", async () => {
    const b = await un("mon panier moyen le midi en novembre");
    expect(b.texte).toBe("20,00 € TTC par couvert le midi, contre 25,83 € le soir.");
    expect(b.certitude).toBe("sure");
    expect((await un("ticket moyen du soir en octobre")).certitude).toBe("partielle");
  });

  it("lit tous les samedis pour ce qui se vend le samedi", async () => {
    const b = await un("qu'est-ce qui se vend le mieux le samedi en novembre");
    // Quatre samedis : 2 000 € puis trois fois 1 000 €.
    expect(b.cases[0]).toEqual(["Côte de bœuf", "160", "5 000,00 €"]);
    expect(b.texte).toContain("sur 4 jours");
  });

  it("situe un service dans la semaine, et la plus creuse des heures", async () => {
    expect((await un("ça vaut le coup d'ouvrir le lundi midi ?")).texte).toContain(
      "Le lundi midi fait 400,00 € HT en moyenne",
    );
    expect((await un("mes heures creuses en novembre")).texte).toContain("le plus faible est « 20 h »");
  });

  it("dit ce qu'il ne fait pas", async () => {
    expect((await un("prépare-moi un message pour l'équipe")).titre).toBe("Écrire un texte");
    expect((await un("qui fait le plus de remises")).titre).toBe("Remises par personne");
    expect((await un("combien va me coûter le planning de la semaine prochaine")).texte).toContain(
      "Aucun horaire n'est posé",
    );
  });

  it("ne montre rien d'un autre compte", async () => {
    for (const q of ["combien de soirs à plus de 400 € en octobre", "mois à plus de 10 000 € d'achats"])
      expect((await un(q, B.ctx)).certitude).toBe("absente");
  });
});
