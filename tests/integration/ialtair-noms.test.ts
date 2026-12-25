/** IA.LTAIR : personnes, produits, fournisseurs et établissements nommés dans la question, une faute de frappe comprise. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
/** Pose les questions à la suite et rend les blocs de la dernière réponse. */
const blocs = async (questions: string[], ctx: AccessContext = A.ctx) => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(ctx, q, vue, r?.contexte ?? null, NOW);
  return r!.blocs.map((b) => ({ ...b, texte: plat(b.texte) }));
};
const un = async (q: string, ctx?: AccessContext) => (await blocs([q], ctx))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Noms");
  B = await makeTenant("Voisin");
  const companyId = (await createCompany(A.ctx, { legalName: "Noms SAS" })).id;
  const cafe = (await createEstablishment(A.ctx, { companyId, name: "Café Martin" })).id,
    brasserie = (await createEstablishment(A.ctx, { companyId, name: "Brasserie Martin" })).id;
  const salarie = async (ctx: AccessContext, establishmentId: string, firstName: string, birthName: string) =>
    (
      await createEmployee(ctx, {
        establishmentId,
        team: "Salle",
        firstName,
        birthName,
        contract: {
          kind: "cdi",
          startDate: "2025-11-03",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  const yanis = await salarie(A.ctx, cafe, "Yanis", "Fictif");
  const lou = await salarie(A.ctx, brasserie, "Lou", "Fictif");
  await createShift(A.ctx, {
    establishmentId: cafe,
    employeeId: yanis,
    date: "2026-12-26",
    startTime: "10:00",
    endTime: "15:00",
  });
  await createShift(A.ctx, {
    establishmentId: brasserie,
    employeeId: lou,
    date: "2026-12-26",
    startTime: "18:00",
    endTime: "23:00",
  });
  const chezB = (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id;
  const siteB = (await createEstablishment(B.ctx, { companyId: chezB, name: "Voisin" })).id;
  await salarie(B.ctx, siteB, "Kevin", "Secret");

  await createInvoice(A.ctx, {
    establishmentId: cafe,
    supplierId: (await createSupplier(A.ctx, { name: "Crèmerie des Tests" })).id,
    invoiceNumber: "C-1",
    invoiceDate: "2026-12-10",
    lines: [
      { label: "Beurre doux", quantity: "10", unit: "kg", unitPriceHt: "9", vatRate: "5,5", category: "food" },
      { label: "Farine T55", quantity: "20", unit: "kg", unitPriceHt: "1", vatRate: "5,5", category: "food" },
    ].map((l) => ({ ...l, trackPrice: true })) as never,
  });

  const ventes = { [cafe]: ["200.00", "50.00"], [brasserie]: ["600.00", "150.00"] };
  for (const [est, [vin, soupe]] of Object.entries(ventes)) {
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: `noms-${est}`,
        rowCount: 2,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-12-23",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values(
      [
        ["Verre de vin", vin!],
        ["Soupe", soupe!],
      ].map(([product, amount], i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        batchId: batch!.id,
        businessDate: "2026-12-23",
        ticketRef: `T${i}`,
        formatVersion: 2,
        product: product!,
        quantity: "10",
        amountHt: amount!,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: amount!,
        covers: 10,
        rowHash: `noms-${est}-${i}`,
      })),
    );
  }
});
afterAll(async () => {
  await pool.end();
});

describe("les personnes", () => {
  it("un prénom mal écrit est retrouvé, et la réponse le dit", async () => {
    const b = await un("planning de Yaniss");
    expect(b.titre).toBe("Horaires : Yanis Fictif");
    expect(b.aSavoir).toContain("J'ai lu « yanis » là où vous avez écrit « yaniss ».");
  });
  it("un prénom inconnu est dit, au lieu du planning de tout le monde", async () => {
    const b = await un("planning de Kevin");
    expect(b.texte).toBe("Je ne trouve personne du nom de « Kevin » dans votre équipe.");
    expect((await blocs(["planning de Yanis", "et Kevin ?"]))[0]!.texte).toContain("personne du nom de « Kevin »");
  });
  it("de deux noms, celui qui manque n'est pas passé sous silence", async () => {
    const b = await un("planning de Yanis et Kevin samedi");
    expect(b.titre).toBe("Horaires : Yanis Fictif");
    // Dit d'abord, et la réponse n'est plus « sûre » (C15-283).
    expect(b.texte).toMatch(/^Je ne trouve personne du nom de « Kevin » dans votre équipe\. /);
    expect(b.certitude).toBe("partielle");
  });
  it("le prénom et le nom désignent une seule personne", async () => {
    expect((await un("est-ce que Yanis Fictif travaille samedi")).titre).toBe("Horaires : Yanis Fictif");
    expect((await un("Yanis et Lou travaillent samedi ?")).tableau?.lignes).toHaveLength(2);
  });
  it("« qui travaille avec Yanis » montre toute l'équipe du jour", async () => {
    expect((await un("qui travaille avec Yanis samedi")).texte).toContain("2 personnes prévues");
  });
  it("« qui est Lou » : son équipe et son établissement, avec sa fiche", async () => {
    const b = await un("qui est Lou");
    expect(b.texte).toBe("Lou Fictif est dans votre équipe (Salle, Brasserie Martin).");
    expect(b.liens?.[0]?.href).toMatch(/^\/equipe\//);
    expect((await un("Lou est dans quel restaurant")).texte).toBe(b.texte);
  });
  it("sans le droit de voir l'équipe, aucun nom n'est confirmé ni démenti", async () => {
    const ctx: AccessContext = { ...A.ctx, role: "staff", permissions: new Set<Permission>(["sales.view"]) };
    for (const q of ["qui est Lou", "planning de Yaniss", "planning de Kevin"]) {
      const lu = JSON.stringify(await blocs([q], ctx));
      expect(lu).not.toMatch(/Fictif|« Kevin »|« yanis »/);
    }
  });
});

describe("les produits et les fournisseurs", () => {
  it("un produit mal écrit est retrouvé dans le catalogue", async () => {
    const b = await un("prix du beure");
    expect(b.texte).toContain("Beurre doux : dernier achat à 9,00 €");
    expect(b.aSavoir).toContain("J'ai lu « beurre » là où vous avez écrit « beure ».");
  });
  it("deux produits : un prix pour chacun", async () => {
    expect((await blocs(["le beurre et la farine ça coûte combien"])).map((b) => b.titre)).toEqual([
      "Prix : beurre",
      "Prix : farine",
    ]);
  });
  it("un mot qui ne ressemble à rien n'est pas deviné", async () => {
    expect((await un("prix du safran")).texte).toContain("Je ne trouve pas de produit « safran »");
  });
  it("un fournisseur mal écrit est retrouvé, « factures de la crèmerie » compte les siennes", async () => {
    for (const q of ["achats chez la cremrie", "factures de la crèmerie"]) {
      const b = await un(q);
      expect(b.titre, q).toBe("Achats chez Crèmerie des Tests");
      expect(b.texte, q).toContain("110,00 € HT");
    }
  });
  it("le prix de vente vient de la caisse, et non des achats", async () => {
    for (const q of ["prix de vente du vin", "à combien je vends le vin", "le vin on le vend combien"])
      expect((await un(q)).texte, q).toBe("Verre de vin : 40,00 € TTC en moyenne.");
  });
});

describe("les établissements", () => {
  it("« la brasserie » désigne la seule adresse de ce nom", async () => {
    const b = await un("la brasserie a fait combien hier ?");
    expect(b.portee).toContain("Brasserie Martin");
    expect(b.texte).toContain("750,00 € HT");
  });
  it("deux adresses nommées sont comparées", async () => {
    for (const q of [
      "CA café martin hier contre brasserie martin hier",
      "compare le café et la brasserie hier",
      "café martin ou brasserie martin, lequel marche le mieux hier",
    ])
      expect((await un(q)).texte, q).toMatch(
        /Brasserie Martin vend le plus : 750,00 € HT, soit 75 % du total, contre 250,00 € HT/,
      );
  });
  it("« par restaurant » répond pour chacun, et non par un total", async () => {
    const b = await blocs(["ventes de vin hier par restaurant"]);
    expect(b.map((x) => x.texte.split(",").slice(0, 3).join(","))).toEqual(
      expect.arrayContaining([expect.stringContaining("600,00 € HT"), expect.stringContaining("200,00 € HT")]),
    );
    expect(await blocs(["masse salariale par restaurant en décembre"])).toHaveLength(2);
    expect((await un("quel restaurant a la plus grosse masse salariale")).sujet).toBe("personnel");
  });
  it("un établissement seul : la suite de la conversation porte sur lui", async () => {
    expect((await blocs(["le café martin", "CA hier"]))[0]!.texte).toContain("250,00 € HT");
    expect((await blocs(["le café martin", "CA hier", "et les deux ?"]))[0]!.texte).toContain("1 000,00 € HT");
  });
});
