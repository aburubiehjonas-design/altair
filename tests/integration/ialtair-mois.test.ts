/** IA.LTAIR : résultat mois par mois, TVA d'un mois à venir, « dans 3 mois », couverts d'un jour type, limites dites. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { lirePeriode } from "@/lib/ialtair/periode";
import { createExpense } from "@/lib/services/finance/expenses";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
const un = async (q: string) => {
  const b = (await repondre(A.ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mois");
  const companyId = (await createCompany(A.ctx, { legalName: "Mois SAS" })).id;
  const est = (await createEstablishment(A.ctx, { companyId, name: "Table Mois" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "mois",
      rowCount: 5,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-10-01",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // [jour, HT, TVA, couverts] ; les 11 et 18 décembre sont des vendredis.
  const lignes: [string, string, string, number][] = [
    ["2026-10-06", "1000.00", "100.00", 40],
    ["2026-11-10", "400.00", "40.00", 16],
    ["2026-12-11", "2000.00", "200.00", 50],
    ["2026-12-18", "3000.00", "300.00", 70],
    ["2026-12-22", "500.00", "50.00", 20],
  ];
  await db.insert(schema.salesEntries).values(
    lignes.map(([businessDate, amountHt, vatAmount, covers], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${i}`,
      formatVersion: 2,
      product: "Steak",
      quantity: "10",
      amountHt,
      vatRate: "0.1000",
      vatAmount,
      amountTtc: Money.of(amountHt).add(Money.of(vatAmount)).toFixed(),
      covers,
      rowHash: `mois-${i}`,
    })),
  );
  for (const [from, to, amountHt] of [
    ["2026-10-01", "2026-10-31", "100"],
    ["2026-11-01", "2026-11-30", "500"],
    ["2026-12-01", "2026-12-22", "140"],
  ] as const)
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "rent",
      label: "Loyer fictif",
      periodStart: from,
      periodEnd: to,
      amountHt,
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
});
afterAll(async () => {
  await pool.end();
});

describe("mois par mois", () => {
  it("« quel mois j'ai perdu de l'argent ? » compare les résultats, et non les ventes", async () => {
    const b = await un("quel mois j'ai perdu de l'argent");
    expect(b.titre).toBe("Résultat estimé, mois par mois");
    // 400 € de ventes, 500 € de loyer.
    expect(b.texte).toContain("Un mois en perte estimée : novembre 2026");
    expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["octobre 2026", "novembre 2026"]);
    // Dix mois sans vente : la réponse n'est pas marquée sûre.
    expect(b.certitude).toBe("partielle");
  });
  it("« la TVA que je vais payer en janvier » est celle des ventes de décembre", async () => {
    const b = await un("combien je vais payer de tva en janvier");
    expect(b.texte).toContain("550,00 €");
    expect(b.texte).toContain("si votre déclaration est mensuelle");
    expect(b.portee).toContain("décembre 2026");
  });
});

describe("couverts et résultat par personne", () => {
  it("« combien de couverts en moyenne le vendredi ? » donne des couverts", async () => {
    expect((await un("combien de couverts je fais en moyenne le vendredi")).texte).toMatch(/^60 couverts en moyenne/);
    expect((await un("ticket moyen le vendredi en général")).texte).toContain("TTC par couvert");
  });
  it("« combien je gagne par client ? » répartit le résultat sur les couverts", async () => {
    // 5 500 € de ventes, 140 € de loyer, 140 couverts.
    const b = await un("combien je gagne par client");
    expect(b.texte).toContain("38,29 € HT par couvert");
    expect(b.certitude).toBe("partielle");
  });
  it("le panier « à emporter » dit que le chiffre compte tout", async () => {
    const b = await un("quel est le panier moyen à emporter");
    expect(b.texte).toContain("je ne sais pas isoler « à emporter »");
    expect(b.certitude).not.toBe("sure");
  });
});

describe("« dans 3 mois », « dans 10 jours »", () => {
  const p = (t: string) => lirePeriode(t, "2026-12-24")?.entiere;
  it("compte à partir d'aujourd'hui", () => {
    expect(p("ma tresorerie dans 3 mois")).toEqual({ from: "2026-12-24", to: "2027-03-23" });
    expect(p("qui travaille dans 3 jours")).toEqual({ from: "2026-12-27", to: "2026-12-27" });
    expect(p("reservations dans deux semaines")).toEqual({ from: "2027-01-07", to: "2027-01-07" });
  });
  it("ne change pas « dans le mois »", () => {
    expect(p("mon ca dans le mois")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});

describe("le bon sujet, ou la limite dite", () => {
  it.each([
    ["il reste des places ce soir", "reservations"],
    ["quels produits périment bientôt", "haccp"],
    ["est-ce que je peux payer les salaires ce mois", "tresorerie"],
    ["il y a eu des erreurs de livraison", "avoirs"],
    ["quels appareils doivent être révisés", "pannes"],
    ["j'ouvre demain, qu'est-ce que je dois savoir", "a_faire"],
  ])("« %s » : %s", async (q, sujet) => {
    expect((await un(q)).sujet).toBe(sujet);
  });
  it.each([
    ["quel est mon taux de remplissage", "Tables de la salle"],
    ["mon ca par mètre carré", "Surface et durée des repas"],
    ["qui a validé les contrôles hier", "Qui a fait le contrôle"],
    ["combien j'ai payé de cotisations sociales", "Cotisations sociales"],
    ["quand est-ce que je peux prendre des vacances", "Choisir vos dates de vacances"],
    ["quel est mon meilleur vendeur", "Ventes par serveur"],
  ])("« %s » : aucun chiffre, la limite est dite", async (q, titre) => {
    const b = await un(q);
    expect(b.titre).toBe(titre);
    expect(b.chiffres ?? []).toEqual([]);
  });
});
