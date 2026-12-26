/**
 * Finance, onzième tour (C19-088 à 090) : accès enregistrés illisibles, biens immobilisés dans les charges fixes,
 * moyenne des simulations. Données fictives, aucun réseau.
 */
import { addDays } from "@/lib/finance";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { accountingView } from "@/lib/services/finance/accounting-balance";
import { createAsset } from "@/lib/services/finance/fixed-assets";
import { invoiceBoard } from "@/lib/services/finance/invoice-board";
import { payables } from "@/lib/services/finance/payables";
import { createExpense } from "@/lib/services/finance/expenses";
import { fixedChargesOfMonth } from "@/lib/services/finance/fixed-charges";
import { neverReadInPennylane } from "@/lib/services/finance/pennylane-commun";
import { runPennylaneSync } from "@/lib/services/finance/pennylane";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { cashpadToday, runCashpadSync, saveCashpadAccess } from "@/lib/services/finance/cashpad";
import { importSalesFile } from "@/lib/services/finance/sales";
import { knownEdges, strategyBase } from "@/lib/services/finance/strategy";
import { UNREADABLE_TOKEN } from "@/lib/pennylane/token";
import type { Fetcher } from "@/lib/pennylane/client";
import type { Fetcher as CashpadFetcher } from "@/lib/cashpad/client";
import { makeTenant, resetTestDatabase } from "./helpers";

const IC = schema.integrationConnections;
const now = new Date("2026-12-20T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>;
let co: string;
const site = async (name: string) => (await createEstablishment(A.ctx, { companyId: co, name })).id;
const connOf = async (id: string) => (await db.select().from(IC).where(eq(IC.establishmentId, id)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour11");
  co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Accès enregistré illisible (C19-088)", () => {
  it("Pennylane : la page du comptable le dit, la lecture passe en erreur et espace ses essais, sans appel réseau", async () => {
    const est = await site("Clé perdue");
    const calls: string[] = [];
    const fake: Fetcher = async (url) => {
      calls.push(url);
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ user: {}, company: { id: 71, name: "Bistrot SAS" } }),
      };
    };
    await savePennylaneToken(A.ctx, est, "pl_tour11_0123456789abcdefWXYZ", db, fake, { wait: true });
    await db.update(IC).set({ secretEnc: "v1:abime" }).where(eq(IC.establishmentId, est));
    calls.length = 0;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const v = await accountingView(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" }, { fetcher: fake });
    expect(v.companies.map((c) => c.error)).toEqual([UNREADABLE_TOKEN]);
    await runPennylaneSync(await connOf(est), { userId: null, trigger: "auto" }, db, fake, now, async () => null);
    quiet.mockRestore();
    const c = await connOf(est);
    expect(c.status).toBe("error");
    expect(c.lastError).toBe(UNREADABLE_TOKEN);
    expect(c.nextSyncAt!.getTime()).toBeGreaterThan(now.getTime());
    expect(calls).toEqual([]);
  });

  it("Cashpad : lecture en erreur expliquée, écran du jour sans exception", async () => {
    const est = await site("Caisse perdue");
    const calls: string[] = [];
    const fake: CashpadFetcher = async (url) => {
      calls.push(url);
      return { status: 200, text: async () => JSON.stringify({ succeeded: true, data: [] }) };
    };
    await saveCashpadAccess(
      A.ctx,
      est,
      { baseUrl: "", installationId: "instfictive01", email: "api@exemple.test", token: "cpfictif0123456789abcdef" },
      db,
      fake,
    );
    await db.update(IC).set({ secretEnc: "v1:abime" }).where(eq(IC.establishmentId, est));
    calls.length = 0;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await runCashpadSync(await connOf(est), { userId: null, trigger: "auto" }, db, fake, now);
    const day = await cashpadToday(A.ctx, est, now, db, fake);
    quiet.mockRestore();
    expect(day.figures).toEqual([]);
    expect(day.error).toMatch(/illisible/);
    const c = await connOf(est);
    expect(c.status).toBe("error");
    expect(c.lastError).toMatch(/illisible/);
    expect(calls).toEqual([]);
  });
});

describe("Charges fixes (C19-089)", () => {
  it("la pièce d'un bien immobilisé n'est plus citée comme charge du mois", async () => {
    const est = await site("Assurances");
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "pennylane",
      status: "connected",
    });
    const add = async (externalId: string, thirdParty: string, ht: string) =>
      (
        await db
          .insert(schema.pennylaneRecords)
          .values({
            organizationId: A.ctx.organizationId,
            establishmentId: est,
            kind: "supplier_invoice",
            externalId,
            number: externalId,
            thirdParty,
            date: "2026-11-05",
            raw: { currency_amount_before_tax: ht },
            categories: [{ id: "1", label: "Loyer", weight: "1", groupId: null }],
          })
          .returning()
      )[0]!.id;
    await add("L-1", "Bailleur Exemple", "2000");
    const bien = await add("B-1", "Droit au bail Exemple", "12000");
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    const names = async () =>
      (await fixedChargesOfMonth(A.ctx, [est], nov)).rows
        .find((r) => r.category === "rent")!
        .pennylane.map((l) => l.supplier);
    expect((await names()).sort()).toEqual(["Bailleur Exemple", "Droit au bail Exemple"]);
    await createAsset(A.ctx, {
      establishmentId: est,
      label: "Droit au bail",
      category: "materiel_cuisine",
      financing: "achat",
      acquiredOn: "2026-11-05",
      amountHt: "12000",
      pennylaneRecordId: bien,
    });
    expect(await names()).toEqual(["Bailleur Exemple"]);
  });
});

describe("Simulations : mois sans chiffre d'affaires connu (C19-090)", () => {
  const m = (month: string, known: boolean) => ({ from: `${month}-01`, to: `${month}-28`, known });

  it("les mois inconnus du bord sortent, un mois vide au milieu reste, rien de connu ne change rien", () => {
    const run = (...k: boolean[]) => {
      const r = knownEdges([m("2026-09", k[0]!), m("2026-10", k[1]!), m("2026-11", k[2]!)]);
      return [r.months, r.missingMonths];
    };
    expect(run(true, true, true)).toEqual([3, []]);
    expect(run(true, true, false)).toEqual([2, ["2026-11"]]);
    expect(run(false, true, false)).toEqual([1, ["2026-09", "2026-11"]]);
    expect(run(true, false, true)).toEqual([3, []]);
    expect(run(false, false, false)).toEqual([3, []]);
  });

  it("ventes de novembre pas encore importées : 30 000 € par mois et non 20 000, loyer mensuel inchangé", async () => {
    const est = await site("Import en retard");
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "rent",
      label: "Loyer",
      periodStart: "2026-01-01",
      amountHt: "3000",
      vatRate: "0.20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    });
    const sell = async (days: string[]) => {
      const r = await importSalesFile(A.ctx, {
        establishmentId: est,
        fileName: `${days[0]}.csv`,
        today: "2026-12-01",
        content: [
          "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
          ...days.map((d) => `${d};T-${d};Cuisine;33000,00;10;;20;CB`),
        ].join("\n"),
      });
      expect(r.ok).toBe(true);
    };
    await sell(["2026-08-10", "2026-09-10", "2026-10-10"]);
    const b = await strategyBase(A.ctx, [est], "2026-12-01");
    expect([b.months, b.missingMonths, b.salesStart]).toEqual([2, ["2026-11"], null]);
    expect(b.revenueHt).toBe("60000.00");
    expect(b.chargesByCategory).toEqual([{ category: "rent", amountHt: "6000.00" }]);
    // C19-121 : ni salaires ni achats, la page le dit au lieu de répondre « oui, embauchez ».
    expect(b.gaps).toEqual({ payroll: true, rent: false, goods: true, shortMonths: [] });
    await sell(["2026-11-10"]);
    const all = await strategyBase(A.ctx, [est], "2026-12-01");
    expect([all.months, all.missingMonths, all.revenueHt]).toEqual([3, [], "90000.00"]);
    for (const [month, amountHt] of [
      ["2026-09", "9000"],
      ["2026-10", "9000"],
      ["2026-11", "500"],
    ] as const)
      await createExpense(A.ctx, {
        establishmentId: est,
        category: "food",
        label: `Achats ${month}`,
        periodStart: `${month}-01`,
        periodEnd: `${month}-28`,
        amountHt,
        vatRate: "0.055",
        dataStatus: "real_unvalidated",
      });
    expect((await strategyBase(A.ctx, [est], "2026-12-01")).gaps).toMatchObject({
      goods: false,
      shortMonths: ["2026-11"],
    });
  });

  it("simulations : ventes arrêtées avant la fin de la base, dites (C19-145)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Ventes en retard SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Ventes en retard" })).id;
    const rows = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
    for (let d = "2026-08-20"; d <= "2026-11-10"; d = addDays(d, 1)) rows.push(`${d};S-${d};Cuisine;110,00;10;2;CB`);
    const file = { establishmentId: e, fileName: "retard.csv", today: "2026-12-01", content: rows.join("\n") };
    expect((await importSalesFile(A.ctx, file)).ok).toBe(true);
    const b = await strategyBase(A.ctx, [e], "2026-12-01");
    expect(b.sales!.late).toEqual([{ id: e, until: "2026-11-10", missing: 19 }]);
    expect(b.sales!.holes).toEqual([]);
  });
});

describe("À payer (C19-091 et 092)", () => {
  const add = (est: string, externalId: string, v: Partial<typeof schema.pennylaneRecords.$inferInsert>) =>
    db.insert(schema.pennylaneRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId,
      amount: "240.00",
      remaining: "240.00",
      paymentStatus: "unpaid",
      raw: {},
      ...v,
    });

  it("doublon d'une facture déjà payée le mois d'avant : en attente, sur la liste comme dans À payer", async () => {
    const est = await site("Doublons");
    await add(est, "1", {
      number: "BD-77",
      thirdParty: "Boissons Durand",
      date: "2026-10-28",
      remaining: "0.00",
      paymentStatus: "paid",
    });
    await add(est, "2", { number: "BD 77", thirdParty: "BOISSONS DURAND", date: "2026-11-04", dueDate: "2026-12-04" });
    // Même numéro un an plus tôt (numérotation qui recommence) ou d'un autre fournisseur : pas un doublon.
    await add(est, "3", { number: "12", thirdParty: "Petit Artisan", date: "2025-11-10", paymentStatus: "paid" });
    await add(est, "4", { number: "12", thirdParty: "Petit Artisan", date: "2026-11-10", dueDate: "2026-12-10" });
    await add(est, "5", { number: "BD-77", thirdParty: "Fleurs Martin", date: "2026-11-12", dueDate: "2026-12-12" });
    const due = await payables(A.ctx, [est], "2026-11-20");
    expect(due.map((p) => [p.number, p.decision, p.decisionReason])).toEqual([
      ["BD 77", "hold", "Doublon possible"],
      ["12", "pay", null],
      ["BD-77", "pay", null],
    ]);
    const { rows } = await invoiceBoard(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" });
    expect(rows.map((r) => [r.number, r.state === "doublon"]).sort()).toEqual([
      ["12", false],
      ["BD 77", true],
      ["BD-77", false],
    ]);
  });

  it("jamais lu dans Pennylane : signalé, sauf si des factures sont déjà connues", async () => {
    const [vide, connu] = [await site("Jamais relié"), await site("Déjà lu")];
    await add(connu, "1", { number: "X-1", thirdParty: "Exemple", date: "2026-11-04" });
    expect(await neverReadInPennylane(A.ctx, [vide, connu])).toEqual([vide]);
    const B = await makeTenant("Tour11 voisin");
    expect(await neverReadInPennylane(B.ctx, [connu])).toEqual([connu]);
    await expect(neverReadInPennylane({ ...A.ctx, role: "staff" }, [vide])).rejects.toThrow();
  });
});
