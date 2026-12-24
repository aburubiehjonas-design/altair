/** IA.LTAIR : des questions écrites comme on parle, comprises du premier coup (contrat, simulation, carte, commandes reçues). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
const un = async (q: string, ctx: AccessContext = A.ctx) => {
  const b = (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Premier");
  const organizationId = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Premier SAS" })).id;
  const est = (await createEstablishment(A.ctx, { companyId, name: "Table Premier" })).id;
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Cuisine",
    firstName: "Camille",
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2025-11-03", position: "Commis", weeklyHours: "39", hourlyRateGross: "13" },
  });
  const [boucher] = await db
    .insert(schema.suppliers)
    .values({ organizationId, name: "Boucherie Fictive", createdBy: A.ctx.userId })
    .returning({ id: schema.suppliers.id });
  await db.insert(schema.purchaseOrders).values({
    organizationId,
    establishmentId: est,
    supplierId: boucher!.id,
    number: "BC-1",
    status: "received",
    expectedDate: "2026-12-24",
    receivedDate: "2026-12-24",
    createdBy: A.ctx.userId,
  });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "premier",
      rowCount: 5,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2025-12-01",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  const lignes: [string, string, string][] = [
    ["2025-12-10", "Steak", "1000.00"],
    ["2026-10-13", "Steak", "500.00"],
    ["2026-11-10", "Steak", "1000.00"],
    ["2026-12-10", "Formule midi", "600.00"],
    ["2026-12-11", "Steak", "1400.00"],
    ["2026-12-12", "Plat du jour", "200.00"],
  ];
  await db.insert(schema.salesEntries).values(
    lignes.map(([businessDate, product, amountHt], i) => ({
      organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate,
      ticketRef: `P${i}`,
      formatVersion: 2,
      product,
      quantity: "10",
      amountHt,
      vatRate: "0.1000",
      vatAmount: Money.of(amountHt).div(10).round().toFixed(),
      amountTtc: Money.of(amountHt).mul("1.1").round().toFixed(),
      covers: 10,
      rowHash: `premier-${i}`,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("ventes", () => {
  it("« la formule midi » et « le plat du jour » sont des produits, pas un service ni une date", async () => {
    expect((await un("la formule midi ça représente combien")).texte).toContain("600,00 € HT");
    expect((await un("le plat du jour se vend bien ?")).texte).toContain("200,00 € HT");
  });
  it("« qu'est-ce qui ne se vend pas » donne le bas de la liste", async () => {
    const b = await un("qu'est-ce qui ne se vend pas");
    expect(b.titre).toBe("Produits les moins vendus");
    expect(b.texte).toContain("Plat du jour");
  });
  it("« si je vends 10 % de plus » calcule sur les 4 dernières semaines", async () => {
    const b = await un("si je vends 10 % de plus je gagne combien");
    expect(b.texte).toContain("220,00 € HT de plus");
    expect(b.certitude).toBe("partielle");
    expect((await un("si mes ventes baissent de 5 %")).texte).toContain("110,00 € HT de moins");
  });
  it("compare à la période demandée, sans prendre l'an dernier pour la réponse", async () => {
    const b = await un("on est au-dessus ou en dessous de l'an dernier");
    expect(b.portee).toContain("2026");
    expect(b.texte).toMatch(/C'est .*2025/);
    expect((await un("le mois dernier était meilleur que celui d'avant ?")).texte).toContain("+100");
  });
});

describe("équipe", () => {
  it("donne le contrat d'une personne, jamais son salaire", async () => {
    const b = await un("quel est le contrat de Camille");
    expect(b.texte).toBe("CDI, poste « Commis », 39 h par semaine. Depuis le 03/11/2025, sans date de fin.");
    expect(JSON.stringify(b)).not.toMatch(/13,00|\b13 ?€/);
    expect((await un("quand finit le contrat de Camille")).titre).toContain("Fin de contrat");
  });
  it("ne donne pas ce contrat sans le droit de voir l'équipe", async () => {
    const seul = {
      ...A.ctx,
      role: "staff",
      permissions: new Set<Permission>(["ialtair.use", "documents.view"] as never),
    };
    expect(JSON.stringify(await un("quel est le contrat de Camille", seul as AccessContext))).not.toContain("Commis");
  });
});

describe("achats", () => {
  it("« j'ai reçu quoi aujourd'hui » liste les commandes reçues", async () => {
    const b = await un("j'ai reçu quoi aujourd'hui");
    expect(b.titre).toBe("Livraisons reçues");
    expect(b.tableau!.lignes).toEqual([["Boucherie Fictive", "24/12/2026"]]);
    expect((await un("qu'est-ce qu'on a reçu hier")).texte).toContain("Aucune commande réceptionnée");
  });
  it("« payé au boucher » désigne le fournisseur", async () => {
    expect((await un("combien j'ai payé au boucher")).titre).toContain("Boucherie Fictive");
    expect((await un("combien j'ai payé à la boucherie")).titre).toContain("Boucherie Fictive");
  });
});

describe("limites", () => {
  it("dit ce qu'il ne calcule pas au lieu de donner un autre chiffre", async () => {
    expect((await un("combien coûte un arrêt maladie")).titre).toBe("Coût d'une absence");
    expect((await un("combien coûte un serveur à temps plein")).titre).toBe("Simuler une embauche");
    expect((await un("combien je me verse")).titre).toBe("Votre rémunération");
    expect((await un("j'ai un contrôle bientôt ?")).titre).toBe("Contrôle officiel");
  });
});

describe("après un refus", () => {
  const suite = async (...questions: string[]) => {
    let r = await repondre(A.ctx, questions[0]!, vue, null, NOW);
    for (const q of questions.slice(1)) r = await repondre(A.ctx, q, vue, r.contexte, NOW);
    return r.blocs[0]!;
  };
  it("« pourquoi ? » parle du refus, et non du sujet encore d'avant", async () => {
    const b = await suite("mes ventes par heure en décembre", "combien gagne Camille Fictif ?", "pourquoi ?");
    expect(b.titre).toBe("Salaire d'une personne");
    expect((await suite("masse salariale", "CA du 31 février", "pourquoi ?")).titre).toBe("Date à vérifier");
  });
  it("une période corrigée reprend le sujet de la date impossible, jamais un chiffre après un refus", async () => {
    const b = await suite("masse salariale", "CA du 31 février", "non je voulais dire la semaine dernière");
    expect(b.sujet).toBe("ca");
    expect(b.portee).toContain("14 au 20 décembre");
    const c = await suite(
      "mes ventes par heure",
      "combien gagne Camille Fictif ?",
      "non je voulais dire la semaine dernière",
    );
    expect(c.sujet).toBe("incompris");
  });
});
