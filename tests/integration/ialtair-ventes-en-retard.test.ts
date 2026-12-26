/** IA.LTAIR le matin, avant l'arrivée des ventes de la veille, et ce que rapporte chaque jour. Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { lastSalesDays } from "@/lib/services/finance/sales";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Vendredi 25 décembre 2026, 8 h à Paris : rien n'est encore reçu pour le jeudi 24.
const NOW = new Date("2026-12-25T07:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let cafe: string, brasserie: string;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string, ctx = A.ctx) => {
  const b = (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: plat(b.texte), points: (b.points ?? []).map(plat), aSavoir: (b.aSavoir ?? []).map(plat) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retard");
  B = await makeTenant("Voisin du retard");
  const o = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Retard SAS" })).id;
  // Café : 100 € par jour, 50 € le dimanche, reçu jusqu'au 23. Brasserie : 300 €, 600 € le week-end, reçue jusqu'au 22.
  const vendre = async (name: string, au: string, montant: (rang: number) => number) => {
    const establishmentId = (await createEstablishment(A.ctx, { companyId, name })).id;
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: o,
        establishmentId,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: name,
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-10-01",
        periodTo: au,
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    const lignes = [];
    for (let j = "2026-10-01"; j <= au; j = addDaysIso(j, 1)) {
      const ht = `${montant((new Date(`${j}T12:00:00Z`).getUTCDay() + 6) % 7)}.00`;
      lignes.push({
        organizationId: o,
        establishmentId,
        batchId: batch!.id,
        businessDate: j,
        ticketRef: `R${j}`,
        formatVersion: 2,
        soldTime: "12:30:00",
        product: "Plat du jour",
        category: "Cuisine",
        quantity: "1",
        amountHt: ht,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: ht,
        covers: 5,
        rowHash: `${name}-${j}`,
      });
    }
    await db.insert(schema.salesEntries).values(lignes);
    return establishmentId;
  };
  cafe = await vendre("Café Rivoli", "2026-12-23", (r) => (r === 6 ? 50 : 100));
  brasserie = await vendre("Brasserie Rivoli", "2026-12-22", (r) => (r >= 5 ? 600 : 300));

  // Le café, du 26 octobre au 20 décembre (56 jours, 5 200 € de ventes) : 25 % de marchandises, livrées un seul lundi.
  const supplierId = (await createSupplier(A.ctx, { name: "Grossiste fictif" })).id;
  await createInvoice(A.ctx, {
    establishmentId: cafe,
    supplierId,
    invoiceNumber: "R-1",
    invoiceDate: "2026-11-09",
    lines: [
      { label: "Farine", quantity: "1", unit: "kg", unitPriceHt: "1300", vatRate: "5,5", category: "food" },
    ] as never,
  });
  // 20 € de salaires et 25 € de loyer par jour.
  for (const [category, label, amountHt] of [
    ["payroll", "Salaires fictifs", "1120"],
    ["rent", "Loyer fictif", "1400"],
  ] as const)
    await createExpense(A.ctx, {
      establishmentId: cafe,
      category,
      label,
      periodStart: "2026-10-26",
      periodEnd: "2026-12-20",
      amountHt,
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
  await db.insert(schema.reviews).values(
    (
      [
        ["2026-12-02", 1, "Attente trop longue."],
        ["2026-12-10", 2, "Plat froid."],
        ["2026-12-20", 5, "Parfait."],
      ] as const
    ).map(([reviewedOn, rating, text], i) => ({
      organizationId: o,
      establishmentId: cafe,
      source: "google",
      reviewedOn,
      rating,
      text,
      fingerprint: `retard-${i}`,
      createdBy: A.ctx.userId,
    })),
  );
}, 120_000);
afterAll(async () => {
  await pool.end();
});

describe("Les ventes d'hier ne sont pas encore reçues", () => {
  it("compare les mêmes jours, au lieu d'annoncer une baisse", async () => {
    const b = await un("CA du café cette semaine");
    expect(b.texte).toContain("300,00 € HT");
    expect(b.points.join(" ")).toMatch(/CA HT stable par rapport à la semaine d'avant \(du 14 au 16 décembre 2026\)/);
    expect(b.aSavoir.join(" ")).toContain("Aucune vente reçue après le 23/12/2026");
  });
  it("fait de même pour les 7 derniers jours et pour une comparaison écrite", async () => {
    expect((await un("CA du café des 7 derniers jours")).points.join(" ")).toContain("CA HT stable");
    expect((await un("CA du café cette semaine par rapport à la semaine dernière")).texte).toContain(
      "stable par rapport à la semaine dernière (du 14 au 16 décembre 2026)",
    );
  });
  it("l'objectif compare les coûts et les ventes aux mêmes dates (CA15-32)", async () => {
    // Un salaire du 1er au 24 décembre, 24 € : 23 € face aux ventes reçues jusqu'au 23.
    await createExpense(A.ctx, {
      establishmentId: brasserie,
      category: "payroll",
      label: "Extra fictif",
      periodStart: "2026-12-24",
      periodEnd: "2026-12-24",
      amountHt: "1000",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    });
    for (const establishmentId of [cafe, brasserie])
      await db.insert(schema.monthlyBudgets).values({
        organizationId: A.ctx.organizationId,
        establishmentId,
        month: "2026-12-01",
        revenueHt: "9000",
        laborCostPct: "35",
      } as never);
    const personnel = await un("masse salariale de décembre");
    const b = await repondre(A.ctx, "où en est mon objectif du mois", vue, null, NOW);
    const ligne = b.blocs[0]!.tableau!.lignes.find((x) => x[0] === "Coût du personnel")!;
    expect(personnel.texte).toContain(plat(ligne[2]!));
  });
  it("nomme l'adresse dont les ventes s'arrêtent plus tôt", async () => {
    expect((await un("CA de la semaine")).aSavoir).toContain(
      "Brasserie Rivoli : ventes reçues jusqu'au 22/12/2026 seulement.",
    );
  });
  it("compare les produits sur la même durée, sans annoncer une fausse baisse (CA15-25)", async () => {
    // Du 25 novembre au 23 décembre : 29 jours dont 4 dimanches, 2 700 €. Les 29 jours d'avant : autant.
    const c = await un("quel plat est en baisse au café");
    expect([c.titre, c.certitude]).toEqual(["Produits en baisse", "sure"]);
    expect(c.texte).toMatch(/^Aucun produit en baisse/);
    expect(c.portee).toContain("du 25 novembre au 23 décembre 2026");
    expect(c.aSavoir.join(" ")).toContain("Aucune vente reçue après le 23/12/2026");
    expect(c.aSavoir).toContain("Un écart de moins de 1 % compte comme stable.");
    // La brasserie s'arrête un jour plus tôt : la réponse le dit, et n'est plus donnée pour sûre.
    const t = await un("quel plat est en baisse");
    expect(t.certitude).toBe("partielle");
    expect(t.aSavoir).toContain("Brasserie Rivoli : ventes reçues jusqu'au 22/12/2026 seulement.");
  });
  it("donne le dernier jour reçu quand on demande hier", async () => {
    expect((await un("combien le café a fait hier")).texte).toContain(
      "Dernières ventes reçues : 100,00 € HT, le mercredi 23/12/2026.",
    );
    expect((await un("résultat du café hier")).texte).toContain("Dernières ventes reçues : le mercredi 23/12/2026.");
    expect((await un("quoi de neuf ce matin")).portee).toContain("mercredi 23 décembre 2026");
  });
  it("« du vendredi », demandé un vendredi : le dernier vendredi fini", async () => {
    expect((await un("CA du café du vendredi")).portee).toContain("vendredi 18 décembre 2026");
  });
  it("ne lit que les établissements permis", async () => {
    const p = { from: "2026-12-01", to: "2026-12-24" };
    expect(await lastSalesDays(A.ctx, [cafe, brasserie], p)).toEqual(
      new Map([
        [cafe, "2026-12-23"],
        [brasserie, "2026-12-22"],
      ]),
    );
    expect(await lastSalesDays(A.ctx, [], p)).toEqual(new Map());
    await expect(lastSalesDays(B.ctx, [cafe], p)).rejects.toThrow();
    await expect(lastSalesDays({ ...A.ctx, role: "staff", permissions: new Set() }, [cafe], p)).rejects.toThrow();
  });
});

describe("Un week-end", () => {
  it("se compare au week-end d'avant, et non au jeudi et au vendredi", async () => {
    const b = await un("CA de la brasserie le week-end dernier");
    expect(b.texte).toContain("1 200,00 € HT");
    expect(b.points[0]).toBe(
      "CA HT stable par rapport aux mêmes jours, la semaine d'avant (du 12 au 13 décembre 2026).",
    );
  });
});

describe("Ce que rapporte chaque jour", () => {
  it("nomme le jour en perte, sans charger le jour de livraison", async () => {
    const b = await un("quel jour de la semaine je perds de l'argent au Café Rivoli");
    expect(b.titre).toBe("Résultat estimé, jour par jour de la semaine");
    // Dimanche : 50 − 12,50 − 20 − 25. Les autres jours, lundi de livraison compris : 100 − 25 − 20 − 25.
    expect(b.texte).toContain("vous perdez de l'argent le dimanche (−7,50 €)");
    expect(b.tableau!.lignes.map((l) => plat(l[1]!))).toEqual([...Array(6).fill("30,00 €"), "−7,50 €"]);
  });
  it("dit ce que laisse un jour d'ouverture avant le loyer", async () => {
    const b = await un("ça vaut le coup d'ouvrir le dimanche au Café Rivoli");
    expect(b.texte).toContain("Une fois payées les marchandises (12,50 €) et l'équipe (20,00 €), il reste 17,50 €");
  });
  it("ne chiffre rien sans achats connus", async () => {
    const b = await un("quel jour de la semaine la brasserie perd de l'argent");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("il manque les ventes, les achats ou les salaires");
    expect((await un("ça vaut le coup d'ouvrir la brasserie le dimanche")).texte).not.toContain("il reste");
  });
  it("donne la moyenne par jour avant le total", async () => {
    expect((await un("combien le café gagne par jour en novembre")).texte).toMatch(/par jour, en moyenne sur 30 jours/);
  });
});

describe("Des questions simples qui partaient à côté", () => {
  it("le dernier mauvais avis", async () => {
    expect((await un("quel est le dernier mauvais avis")).texte).toContain(
      "Le dernier mauvais avis : 2 sur 5, le 10/12/2026",
    );
  });
  it("mon loyer : un mois entier", async () => {
    expect((await un("quel est mon loyer")).portee).toContain("novembre 2026");
    expect((await un("mon loyer ce mois-ci")).portee).toContain("décembre 2026");
  });
  it("sur plusieurs années, aucune comparaison qui se recouvre", async () => {
    expect((await un("CA depuis le 1er janvier 2024")).points.join(" ")).not.toContain("un an avant");
  });
});

describe("Des jours nommés sur une autre période (CA15-20, CA15-21)", () => {
  it.each([
    // Au café, 100 € par jour et 50 € le dimanche.
    ["CA du Café Rivoli du mardi au jeudi de la semaine dernière", "du 15 au 17 décembre 2026", "300,00 € HT"],
    ["CA du Café Rivoli de vendredi à dimanche la semaine dernière", "du 18 au 20 décembre 2026", "250,00 € HT"],
    ["CA du Café Rivoli de la deuxième semaine de novembre", "du 8 au 14 novembre 2026", "650,00 € HT"],
    ["CA du Café Rivoli de la seconde quinzaine de novembre", "du 16 au 30 novembre 2026", "1 400,00 € HT"],
    ["CA du Café Rivoli du premier week-end de décembre", "du 5 au 6 décembre 2026", "150,00 € HT"],
    ["CA du Café Rivoli des 10 derniers jours de novembre", "du 21 au 30 novembre 2026", "900,00 € HT"],
    ["CA du mardi au jeudi en novembre", "novembre 2026", "En tout : 4 800,00 € HT"],
  ])("%s", async (q, periode, montant) => {
    const b = await un(q);
    expect(b.portee).toContain(periode);
    expect(b.texte).toContain(montant);
  });
  it("ticket moyen et couverts d'un jour : le mois demandé", async () => {
    // Le samedi : (100 + 600) € pour 10 couverts.
    const b = await un("ticket moyen du samedi en novembre");
    expect(b.portee).toContain("novembre 2026");
    expect(b.texte).toContain("70,00 € TTC par couvert en moyenne le samedi");
    expect((await un("couverts du samedi en novembre")).texte).toContain("10 couverts en moyenne le samedi");
  });
  it("dit quand un jour n'est pas séparé du mois", async () => {
    const b = await un("résultat du samedi en novembre");
    expect(b.texte).toContain("je ne sais pas isoler « samedi »");
    expect(b.certitude).toBe("partielle");
    expect((await un("résultat de novembre")).texte).not.toContain("isoler");
  });
});
