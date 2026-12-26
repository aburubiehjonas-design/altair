/** IA.LTAIR : une question sur un fournisseur, une famille, un produit ou quelques jours ne reçoit pas le total à la place. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createExpense } from "@/lib/services/finance/expenses";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

const lisible = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const poser = (q: string, avant: Reponse | null = null, ctx = A.ctx) =>
  repondre(ctx, q, vue, avant?.contexte ?? null, NOW);
/** Une conversation : la dernière réponse. */
async function suite(...questions: string[]) {
  let r: Reponse | null = null;
  for (const q of questions) r = await poser(q, r);
  return r!.blocs[0]!;
}
const montant = (b: Reponse["blocs"][number]) => b.chiffres?.[0]?.figure.value ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Précis");
  B = await makeTenant("Autre");
  const co = (await createCompany(A.ctx, { legalName: "Précis SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Chez Nino" })).id;
  const acheter = async (nom: string, numero: string, date: string, lignes: [string, string, string, string][]) => {
    const id = (await createSupplier(A.ctx, { name: nom })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: id,
      invoiceNumber: numero,
      invoiceDate: date,
      lines: lignes.map(([label, quantity, unitPriceHt, category]) => ({
        label,
        quantity,
        unit: "kg",
        unitPriceHt,
        vatRate: "5,5",
        category,
        trackPrice: label === "Beurre doux",
      })) as never,
    });
  };
  const beurre = (
    await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", catalogPriceHt: "9" })
  ).id;
  await createProduct(A.ctx, { name: "Safran", unit: "g", category: "food", catalogPriceHt: "3" });
  await acheter("Metro Nanterre", "M-1", "2026-12-04", [
    ["Bœuf haché", "10", "12", "food"],
    ["Tomates grappe", "20", "2", "food"],
  ]);
  await acheter("Cave des Tests", "C-1", "2026-12-05", [["Vin rouge", "30", "5", "beverage"]]);
  await acheter("Primeur Fictif", "P-1", "2026-11-06", [
    ["Carottes", "10", "1", "food"],
    ["Beurre doux", "2", "9", "food"],
  ]);
  await createSupplier(A.ctx, { name: "Pain Doré" });

  const inv = await createInventory(A.ctx, { establishmentId: est, countDate: "2026-12-20" });
  await saveInventoryCounts(A.ctx, inv.id, [{ itemId: beurre, quantity: "7" }]);
  await validateInventory(A.ctx, inv.id);

  const lea = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Léa",
    birthName: "Fictive",
    contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
  });
  await db.insert(schema.planningAbsences).values(
    ["2026-12-02", "2026-12-25"].map((date) => ({
      organizationId: A.org.id,
      employeeId: lea.id,
      date,
      kind: "conge_paye" as const,
      part: "journee" as const,
      createdBy: A.ctx.userId,
    })),
  );

  const jours = Array.from({ length: 400 }, (_, i) => addDaysIso("2025-11-18", i)); // jusqu'au 22/12/2026
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "ventes.csv",
      fileSha256: "ventes",
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]!,
      periodTo: jours.at(-1)!,
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map((d) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate: d,
      ticketRef: d,
      // 100 € par jour en 2025, 200 € en 2026 : une comparaison à l'envers se verrait tout de suite.
      amountHt: d < "2026" ? "100.00" : "200.00",
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: d < "2026" ? "100.00" : "200.00",
      covers: 10,
      formatVersion: 2,
      product: "Plat du jour",
      category: "Plats",
      quantity: "1",
      service: Number(d.slice(8)) % 2 ? "midi" : "soir",
      rowHash: d,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("achats : un fournisseur, une famille, un produit", () => {
  it("le fournisseur nommé, même après une première question", async () => {
    const b = await suite("combien j'ai acheté chez Metro ce mois-ci");
    expect(montant(b)).toBe("160.00");
    expect(b.titre).toBe("Achats chez Metro Nanterre");
    expect(montant(await suite("combien j'ai acheté ce mois-ci", "et chez Metro ?"))).toBe("160.00");
    expect(montant(await suite("combien j'ai acheté ce mois-ci", "et chez la cave ?"))).toBe("150.00");
    // La question d'après garde le fournisseur : le total de novembre serait celui du primeur.
    const novembre = await suite("combien j'ai acheté chez Metro ce mois-ci", "et en novembre ?");
    expect(novembre.texte).toContain("Aucun achat chez Metro Nanterre");
  });
  it("un fournisseur inconnu : pas de total à la place", async () => {
    const b = await suite("combien j'ai acheté ce mois-ci", "et chez Transgourmet ?");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toMatch(/pas de fournisseur « transgourmet »/);
    expect(b.texte).not.toMatch(/€/);
  });
  it("une famille ou un produit", async () => {
    for (const [q, ht] of [
      ["combien j'ai dépensé en viande ce mois-ci", "120.00"],
      ["dépenses en boissons ce mois-ci", "150.00"],
      ["combien de tomates j'ai acheté ce mois-ci", "40.00"],
    ] as const) {
      const b = await suite(q);
      expect(montant(b), q).toBe(ht);
      expect(b.certitude, q).toBe("partielle");
    }
    expect(montant(await suite("combien j'ai dépensé en viande ce mois-ci", "et les légumes ?"))).toBe("40.00");
    expect((await suite("combien j'ai dépensé en poisson ce mois-ci")).texte).toMatch(/^Aucun achat « poisson »/);
    expect(montant(await suite("combien j'ai acheté ce mois-ci"))).toBe("310.00");
  });
  it("une autre société ne voit ni ces fournisseurs ni ces achats", async () => {
    const co = (await createCompany(B.ctx, { legalName: "Autre SAS" })).id;
    await createEstablishment(B.ctx, { companyId: co, name: "Autre" });
    const b = (await poser("combien j'ai acheté chez Metro ce mois-ci", null, B.ctx)).blocs[0]!;
    expect(b.certitude).toBe("absente");
    expect(JSON.stringify(b)).not.toMatch(/Nanterre|160/);
  });
});

describe("stock d'un produit", () => {
  it("compté, jamais compté, ou introuvable", async () => {
    expect((await suite("il me reste du beurre ?")).texte).toContain("il reste environ 7 kg");
    expect((await suite("combien de beurre il reste")).texte).toContain("7 kg");
    expect((await suite("il me reste du beurre ?", "et du safran ?")).texte).toMatch(/je ne connais pas son stock/);
    expect((await suite("il me reste du beurre ?", "et du homard ?")).texte).toMatch(/ne trouve pas « homard »/);
    expect((await suite("quels produits sont en rupture")).titre).toBe("Stock");
  });
});

describe("absences de la période demandée", () => {
  it("cette semaine, un seul jour, le mois", async () => {
    const semaine = await suite("qui est absent cette semaine");
    expect(semaine.tableau!.lignes).toEqual([["Léa Fictive", "1 j", "Congé payé"]]);
    expect(semaine.portee).toBe("du 21 au 27 décembre 2026");
    expect((await suite("qui est absent la semaine prochaine")).texte).toMatch(/^Aucune absence/);
    expect((await suite("qui est absent ce mois-ci")).tableau!.lignes[0]![1]).toBe("2 j");
  });
});

describe("documents à renouveler", () => {
  it("les échéances, et non les pièces manquantes", async () => {
    expect((await suite("quels documents sont à renouveler")).texte).toMatch(/je ne connais aucune échéance/);
    await db.insert(schema.businessDocuments).values(
      [
        ["Assurance multirisque", "2026-12-01"],
        ["Contrat de hotte", "2027-01-10"],
        ["Bail", "2030-01-01"],
        ["Plan des lieux", null],
      ].map(([title, expiresOn]) => ({
        organizationId: A.org.id,
        establishmentId: est,
        category: "autre",
        title: title!,
        expiresOn,
        createdBy: A.ctx.userId,
      })) as never,
    );
    const b = await suite("quels documents sont à renouveler");
    expect(b.texte).toMatch(/^2 documents à renouveler, dont 1 déjà échu\. Le plus pressé : Assurance multirisque/);
    expect(b.tableau!.lignes.map((l) => l[2])).toEqual(["Échu", "Bientôt"]);
    expect(b.aSavoir!.join(" ")).toMatch(/1 document enregistré sans date/);
  });
});

describe("comparaisons", () => {
  it("« on fait plus que l'an dernier ? » : l'année en cours, face à la même durée", async () => {
    const b = await suite("on fait plus que l'an dernier ?");
    expect(b.portee).toBe("du 1er janvier au 22 décembre 2026");
    expect(montant(b)).toBe("71200.00");
    expect(b.texte).toMatch(/par rapport à l'année 2025/);
    expect(b.aSavoir!.join(" ")).toContain("j'ai pris cette année");
  });
  it("« mieux que la semaine dernière ? », « moins qu'en novembre ? »", async () => {
    expect((await suite("on fait mieux que la semaine dernière ?")).portee).toMatch(/^du 21 au 22 décembre 2026/);
    const mois = await suite("on fait moins qu'en novembre ?");
    expect(mois.portee).toBe("du 1er au 22 décembre 2026");
    expect(mois.chiffres![0]!.avant!.value).toBe("4400.00");
  });
  it("les couverts disent leur évolution", async () => {
    expect((await suite("combien de couverts la semaine dernière")).points!.join(" ")).toMatch(
      /Couverts .*semaine d'avant/,
    );
  });
});

describe("conversation : la période d'avant part de la réponse précédente", () => {
  it("semaine, mois, année, veille", async () => {
    const portee = async (...q: string[]) => (await suite(...q)).portee;
    expect(await portee("CA de la semaine dernière", "et la semaine d'avant ?")).toBe("du 7 au 13 décembre 2026");
    expect(await portee("CA de la semaine dernière", "et la semaine d'avant ?", "et celle d'avant ?")).toBe(
      "du 30 novembre au 6 décembre 2026",
    );
    expect(await portee("CA de novembre", "et le mois d'avant ?")).toBe("octobre 2026");
    expect(await portee("CA de novembre", "et l'an dernier ?")).toBe("novembre 2025");
    expect(await portee("CA d'hier", "et la veille ?")).toBe("lundi 21 décembre 2026");
  });
  it("le produit ou le service demandé reste celui de la question d'avant", async () => {
    expect((await suite("CA du soir hier", "et la veille ?")).titre).toBe("Ventes : le soir");
    expect((await suite("CA du soir hier", "et le midi ?")).titre).toBe("Ventes : le midi");
    expect((await suite("combien de plats vendus hier", "et la semaine dernière ?")).titre).not.toMatch(/midi|soir/);
  });
  it("une suite proposée ne répète pas la question", async () => {
    expect((await poser("CA de la semaine dernière")).suites).not.toContain("Et la semaine dernière ?");
    expect((await poser("quelle TVA en novembre")).suites.length).toBeGreaterThan(0);
  });
});

describe("chiffres trop beaux quand des achats manquent", () => {
  it("la mise en garde passe avant le chiffre, sans comparaison trompeuse", async () => {
    for (const q of ["marge brute de décembre", "résultat de décembre"]) {
      const b = await suite(q);
      expect(b.texte, q).toMatch(/^Chiffre trop beau, des achats manquent\./);
      expect((b.points ?? []).join(" "), q).not.toMatch(/par rapport/);
    }
    expect((await suite("compte rendu de décembre")).texte).toMatch(/Le résultat n'est pas fiable/);
  });
  it("les nombres sont lisibles", async () => {
    expect(lisible((await suite("CA de cette année")).texte)).toContain("71 200,00 €");
  });
});

describe("meilleur mois", () => {
  it("des mois complets restent classés", async () => {
    const b = (await poser("quel est mon meilleur mois de l'année")).blocs[0]!;
    expect(lisible(b.texte)).toMatch(/^Votre meilleur mois est \p{L}+ 2026 \([\d ,]+ € HT\), le plus faible /u);
  });
});

describe("factures et repères", () => {
  it("un avoir diminue le total et n'est jamais la plus grosse facture (C19-110)", async () => {
    const id = (await createSupplier(A.ctx, { name: "Boucherie Fictive" })).id;
    const piece = (kind: "invoice" | "credit_note", numero: string, prix: string) =>
      createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: id,
        kind,
        invoiceNumber: numero,
        invoiceDate: "2026-10-06",
        lines: [
          { label: "Bœuf", quantity: "1", unit: "kg", unitPriceHt: prix, vatRate: "5,5", category: "food" },
        ] as never,
      });
    await piece("invoice", "B-1", "100");
    await piece("credit_note", "B-2", "300");
    await piece("invoice", "B-3", "500");
    const b = (await poser("les factures de plus de 1 euro chez Boucherie Fictive en octobre")).blocs[0]!;
    expect(lisible(b.texte)).toContain("2 factures");
    const grosse = (await poser("ma plus petite facture chez Boucherie Fictive en octobre")).blocs[0]!;
    expect(lisible(grosse.texte)).toContain("100,00 € HT");
    const tout = (await poser("la liste des factures de la Boucherie Fictive en octobre")).blocs[0]!;
    expect(lisible(tout.texte)).toBe("2 factures et 1 avoir chez Boucherie Fictive, pour 300,00 € HT, avoirs déduits.");
    expect(tout.tableau!.lignes.map((x) => lisible(x[2]!)).sort()).toEqual(["100,00 €", "500,00 €", "−300,00 €"]);
  });

  it("le compte rendu cite le seuil de l'établissement (C19-111)", async () => {
    await savePayrollParameters(A.ctx, {
      establishmentId: est,
      effectiveFrom: "2026-01-01",
      employerChargePct: "40",
      laborAlertPct: "27,5",
    });
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "payroll",
      label: "Salaires fictifs",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "1800",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
    const r = await poser("compte rendu de novembre");
    const points = r.blocs[0]!.points!.join(" ");
    expect(points).toMatch(/Personnel : .* du CA HT \(votre seuil : 27,5 %\)/);
  });
});
