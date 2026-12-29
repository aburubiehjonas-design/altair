import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  closurePending,
  disconnectCashpad,
  getCashpadSettings,
  rereadClosure,
  runCashpadSync,
  saveCashpadAccess,
  testCashpad,
} from "@/lib/services/finance/cashpad";
import { revertImport } from "@/lib/services/finance/sales";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { saveAccount } from "@/lib/services/finance/bank";
import { payables, supplierCredits } from "@/lib/services/finance/payables";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/cashpad/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Finance, septième tour (C19-056 à C19-065). Aucun réseau : Cashpad est simulé, données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let co: string;
const k = (eur: number) => Math.round(eur * 1000);
const tax = (rate: number, ttc: number) => ({ rate: rate * 10, total_with_taxes: k(ttc) });
const receipt = (n: number, ttc: number, extra: Record<string, unknown> = {}) => ({
  sequential_id: n,
  date_closed: "2026-12-17T12:31:00+01:00",
  total_with_taxes: k(ttc),
  items: [
    {
      type: "product",
      quantity: 1000,
      final_price: k(ttc),
      product: { name: "Plat du jour", id: "P1" },
      taxes: [tax(10, ttc)],
    },
  ],
  taxes: [tax(10, ttc)],
  payments: [{ paymentmethod: { name: "CB" }, amount: k(ttc) }],
  ...extra,
});
const closure = (id: number, day: string, receipts: unknown[], total?: number) => ({
  sequential_id: id,
  range_begin_date: `${day}T10:00:00+01:00`,
  ...(total === undefined ? {} : { total: { total_with_taxes: k(total) } }),
  receipts,
});
let archives: Record<string, ReturnType<typeof closure> | null> = {};
let during: (() => Promise<unknown>) | null = null;
const fake: Fetcher = async (url) => {
  const u = new URL(url);
  const body = (data: unknown) => ({ status: 200, text: async () => JSON.stringify({ succeeded: true, data }) });
  if (u.pathname.endsWith("/archives")) {
    const from = Number(u.searchParams.get("start_sequential_id") ?? 0);
    return body(
      Object.keys(archives)
        .map(Number)
        .filter((n) => n >= from)
        .map((n) => ({ sequential_id: n, range_begin_date: "2026-12-17T10:00:00+01:00" })),
    );
  }
  if (u.pathname.endsWith("/archive_content")) {
    await during?.();
    const a = archives[u.searchParams.get("sequential_id")!];
    return a ? body(a) : { status: 400, text: async () => "" };
  }
  return body(null);
};
// Une caisse par restaurant : la même installation reliée deux fois est refusée (C07-216).
const access = (est: string) => ({
  baseUrl: "",
  installationId: `INST${est.replace(/-/g, "")}`,
  email: "api@resto.example",
  token: "cle-api-cashpad-1234",
});
const NOW = new Date("2026-12-19T09:00:00Z"),
  NEXT = new Date("2026-12-20T09:00:00Z");
const newEst = async (name: string) => (await createEstablishment(A.ctx, { companyId: co, name })).id;
const link = async (est: string) => {
  await saveCashpadAccess(A.ctx, est, access(est), db, fake);
};
const conn = async (est: string) =>
  (
    await db.select().from(schema.integrationConnections).where(eq(schema.integrationConnections.establishmentId, est))
  )[0]!;
const auto = async (est: string, now: Date) =>
  runCashpadSync(await conn(est), { userId: null, trigger: "auto" }, db, fake, now);
const refs = async (est: string) =>
  (
    await db
      .select({ r: schema.salesEntries.ticketRef })
      .from(schema.salesEntries)
      .where(eq(schema.salesEntries.establishmentId, est))
  )
    .map((x) => x.r)
    .sort();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour7");
  co = (await createCompany(A.ctx, { legalName: "Tour Sept SAS" })).id;
});
beforeEach(() => {
  archives = {};
  during = null;
});
afterAll(async () => {
  await pool.end();
});

describe("Cashpad : aucune clôture perdue", () => {
  it("un nom de table ou de serveur trop long ne fait plus refuser toute la clôture (C19-056), un ticket vide est ignoré (C19-059)", async () => {
    const est = await newEst("Long");
    archives = {
      1: closure(
        1,
        "2026-12-17",
        [
          receipt(1, 22, { table: "Terrasse côté jardin sous la tonnelle", owner: { name: "J".repeat(110) } }),
          { sequential_id: 2, total_with_taxes: 0, items: [], taxes: [], payments: [] },
        ],
        22,
      ),
    };
    await link(est);
    expect(await auto(est, NOW)).toMatchObject({ imported: 1, tickets: 1, refused: 0, error: null });
    expect(await refs(est)).toEqual(["CP-1"]);
  });

  it("un ticket refusé reste à relire : corrigé, il est ajouté seul, sans doubler les autres (C19-057)", async () => {
    const est = await newEst("Relire");
    const bad = receipt(11, 10, { items: [], taxes: [{ rate: 77, total_with_taxes: k(10) }] });
    archives = { 1: closure(1, "2026-12-17", [receipt(10, 22), bad], 32) };
    await link(est);
    expect(await auto(est, NOW)).toMatchObject({ imported: 1, tickets: 1, refused: 1 });
    const [l] = (await getCashpadSettings(A.ctx, est)).closures;
    expect(l).toMatchObject({ result: "imported", missed: 1, tickets: 1, totalTtc: "22.00", triedAt: "2026-12-19" });
    expect(closurePending(l!)).toBe(true);
    // Même jour : pas de nouvel essai automatique.
    archives["1"] = closure(1, "2026-12-17", [receipt(10, 22), receipt(11, 10)], 32);
    expect(await auto(est, NOW)).toMatchObject({ imported: 0, tickets: 0 });
    // Le lendemain, tout seul.
    expect(await auto(est, NEXT)).toMatchObject({ closures: 0, imported: 1, tickets: 1, refused: 0 });
    expect(await refs(est)).toEqual(["CP-10", "CP-11"]);
    const st = await getCashpadSettings(A.ctx, est);
    expect(st.closures).toHaveLength(1);
    expect(st.closures[0]).toMatchObject({ result: "imported", tickets: 2, totalTtc: "32.00" });
    expect(closurePending(st.closures[0]!)).toBe(false);
  });

  it("un mois clôturé puis rouvert : le bouton « Relire » ajoute les ventes ; droit d'import exigé", async () => {
    const est = await newEst("Mois");
    archives = { 1: closure(1, "2026-12-17", [receipt(10, 22)], 22) };
    await link(est);
    const [close] = await db
      .insert(schema.periodCloses)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        month: "2026-12",
        closedBy: A.userId,
        snapshot: {},
      })
      .returning();
    expect(await auto(est, NOW)).toMatchObject({ imported: 0, refused: 1, error: null });
    expect((await getCashpadSettings(A.ctx, est)).closures[0]).toMatchObject({
      result: "refused",
      tickets: 0,
      missed: 1,
    });
    await db.delete(schema.periodCloses).where(eq(schema.periodCloses.id, close!.id));
    const viewer = { ...A.ctx, role: "viewer" as const, permissions: new Set(["sales.view"]) } as typeof A.ctx;
    await expect(rereadClosure(viewer, est, 1, db, fake)).rejects.toThrow(PermissionDeniedError);
    await expect(rereadClosure(A.ctx, est, 99, db, fake)).rejects.toThrow(/introuvable/);
    expect(await rereadClosure(A.ctx, est, 1, db, fake)).toMatchObject({ imported: 1, tickets: 1, refused: 0 });
    // Import annulé dans Ventes › Import : signalé, et relu seulement à la demande.
    const [batch] = await db
      .select()
      .from(schema.salesImportBatches)
      .where(
        and(eq(schema.salesImportBatches.establishmentId, est), eq(schema.salesImportBatches.status, "completed")),
      );
    await revertImport(A.ctx, batch!.id, "essai d'annulation");
    expect((await getCashpadSettings(A.ctx, est)).closures[0]!.absent).toBe(true);
    await auto(est, NEXT);
    expect(await refs(est)).toEqual([]);
    expect(await rereadClosure(A.ctx, est, 1, db, fake)).toMatchObject({ tickets: 1 });
    expect((await getCashpadSettings(A.ctx, est)).closures[0]!.absent).toBe(false);
  });

  it("un ticket déjà enregistré pour un autre montant est refusé, jamais remplacé", async () => {
    const est = await newEst("Montant");
    archives = { 1: closure(1, "2026-12-17", [receipt(10, 22)], 22) };
    await link(est);
    await auto(est, NOW);
    archives["1"] = closure(1, "2026-12-17", [receipt(10, 25)], 25);
    expect(await rereadClosure(A.ctx, est, 1, db, fake)).toMatchObject({ imported: 0, refused: 1 });
    expect((await getCashpadSettings(A.ctx, est)).closures[0]!.note).toMatch(/22,00 €, Cashpad dit 25,00 €/);
  });

  it("une clôture que Cashpad ne rend pas n'arrête plus les suivantes (C19-058) ; un écart de total se voit", async () => {
    const est = await newEst("Trou");
    archives = { 1: null, 2: closure(2, "2026-12-17", [receipt(20, 11)], 15) };
    await db.insert(schema.integrationConnections).values({
      ...(await (async () => {
        await saveCashpadAccess(A.ctx, est, access(est), db, async (u) =>
          u.includes("/archives") ? { status: 200, text: async () => '{"data":[]}' } : fake(u, { headers: {} }),
        );
        const { id: _id, ...rest } = await conn(est);
        await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.establishmentId, est));
        return rest;
      })()),
    });
    expect(await auto(est, NOW)).toMatchObject({ closures: 2, imported: 1, error: null });
    const st = await getCashpadSettings(A.ctx, est);
    expect(st.closures.map((c) => [c.sequentialId, c.result])).toEqual([
      [2, "imported"],
      [1, "refused"],
    ]);
    expect(st.closures[0]!.note).toMatch(/Total Cashpad 15,00 €, tickets lus 11,00 €/);
  });

  it("caisse déconnectée pendant une lecture : elle reste déconnectée ; un essai garde la dernière clôture lue (C19-060)", async () => {
    const est = await newEst("Course");
    archives = { 1: closure(1, "2026-12-17", [receipt(10, 22)], 22) };
    await link(est);
    await auto(est, NOW);
    // Essai commencé avant la fin d'une lecture : la clôture 2 lue entre-temps n'est pas oubliée.
    archives["2"] = closure(2, "2026-12-18", [receipt(20, 11)], 11);
    let once = true;
    during = async () => {
      if (!once) return;
      once = false;
      await auto(est, NOW);
    };
    await testCashpad(A.ctx, est, db, fake);
    expect((await conn(est)).publicConfig).toMatchObject({ lastSequentialId: 2 });
    archives["3"] = closure(3, "2026-12-18", [receipt(30, 11)], 11);
    during = () => disconnectCashpad(A.ctx, est);
    await auto(est, NOW);
    expect(await conn(est)).toMatchObject({ status: "disabled", secretEnc: null, publicConfig: {} });
  });
});

describe("Tester la caisse pendant une panne (audit 360° C07-052)", () => {
  it("panne passagère : la caisse reste reliée ; accès refusé : en erreur", async () => {
    const est = await newEst("Panne");
    await link(est);
    await testCashpad(A.ctx, est, db, fake);
    const reponse =
      (status: number): Fetcher =>
      async () => ({ status, text: async () => "{}" });
    expect((await testCashpad(A.ctx, est, db, reponse(503))).ok).toBe(false);
    expect((await testCashpad(A.ctx, est, db, () => Promise.reject(new Error("réseau")))).ok).toBe(false);
    expect(await conn(est)).toMatchObject({ status: "connected", lastError: null });
    expect((await testCashpad(A.ctx, est, db, reponse(401))).ok).toBe(false);
    expect((await conn(est)).status).toBe("error");
  });
});

describe("Relevés et factures à payer", () => {
  it("une opération déjà importée ne prend plus la facture de la nouvelle opération (C19-062)", async () => {
    const est = await newEst("Relevé");
    const acc = (
      await saveAccount(A.ctx, null, {
        establishmentId: est,
        name: "Compte courant",
        openingBalance: "0",
        openingDate: "2026-11-01",
      })
    ).id;
    const head = "Date;Libellé;Montant";
    const old = "03/12/2026;VIR METRO FRANCE 1;-211,00";
    await importStatement(A.ctx, { accountId: acc, fileName: "a.csv", content: [head, old].join("\n") });
    const metro = (await createSupplier(A.ctx, { name: "Metro France", paymentTermsDays: 30 })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: metro,
      invoiceNumber: "F-7",
      invoiceDate: "2026-12-04",
      dueDate: "2026-12-05",
      lines: [
        {
          label: "Saumon",
          category: "food",
          quantity: "10",
          unit: "kg",
          unitPriceHt: "20.00",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    const r = await importStatement(A.ctx, {
      accountId: acc,
      fileName: "b.csv",
      content: [head, old, "05/12/2026;VIR METRO FRANCE 2;-211,00"].join("\n"),
    });
    expect(r).toMatchObject({ ok: true, inserted: 1, duplicates: 1, matched: 1 });
  });

  it("une facture Pennylane non payée sans reste écrit figure dans « À payer » pour son montant (C19-065)", async () => {
    const est = await newEst("À payer");
    const rec = (externalId: string, amount: string, remaining: string | null) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice" as const,
      externalId,
      number: externalId,
      date: "2026-12-01",
      dueDate: "2026-12-31",
      thirdParty: "Grossiste démo",
      amount,
      remaining,
      paymentStatus: "unpaid",
      raw: {},
    });
    await db
      .insert(schema.pennylaneRecords)
      .values([rec("A", "120.00", null), rec("B", "80.00", "30.00"), rec("C", "-15.00", null), rec("D", "50.00", "0")]);
    const list = await payables(A.ctx, [est], "2026-12-20");
    expect(list.map((p) => [p.number, p.remainingTtc.toFixed()]).sort()).toEqual([
      ["A", "120.00"],
      ["B", "30.00"],
    ]);
    expect((await supplierCredits(A.ctx, [est])).map((c) => c.amountTtc.toFixed())).toEqual(["15.00"]);
  });
});
