import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { recipeItemOptions } from "@/lib/services/purchasing/recipes-lecture";
import { createProduct } from "@/lib/services/purchasing/products";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import {
  cancelTransfer,
  createTransfer,
  getTransfer,
  listTransfers,
  transferValuesByCategory,
} from "@/lib/services/purchasing/stock-transfers";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { previewEstablishmentDeletion } from "@/lib/services/account/establishment-deletion";
import { D } from "@/lib/finance";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let P: string, L: string, sup: string, beurre: string, sel: string, inv1: string;
const line = (price: string, quantity: string) => ({
  label: "Beurre doux",
  category: "food" as const,
  quantity,
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const base = { transferDate: "2026-11-15" } as const;
const tr = (quantity: string, extra: Record<string, unknown> = {}) => ({
  ...base,
  fromEstablishmentId: P,
  toEstablishmentId: L,
  lines: [{ itemId: beurre, quantity, unit: "kg" }],
  ...extra,
});
const level = async (est: string, asOf = "2026-11-15") =>
  (await stockLevels(A.ctx, est, { asOf })).find((r) => r.item.id === beurre)!;
const nov = { from: "2026-11-01", to: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Transfert");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Transfert SAS" });
  P = (await createEstablishment(A.ctx, { companyId: co.id, name: "Transfert Paris" })).id;
  L = (await createEstablishment(A.ctx, { companyId: co.id, name: "Transfert Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food" })).id;
  sel = (await createProduct(A.ctx, { name: "Sel fin", unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: P,
    supplierId: sup,
    invoiceNumber: "B0",
    invoiceDate: "2026-10-01",
    lines: [line("2.00", "10")],
  });
  inv1 = (await createInventory(A.ctx, { establishmentId: P, countDate: "2026-10-02" })).id;
  await saveInventoryCounts(A.ctx, inv1, [{ itemId: beurre, quantity: "10" }]);
  await validateInventory(A.ctx, inv1); // 10 kg à 2 €
  await createInvoice(A.ctx, {
    establishmentId: P,
    supplierId: sup,
    invoiceNumber: "B1",
    invoiceDate: "2026-11-05",
    lines: [line("3.00", "10")],
  });
  await createInvoice(A.ctx, {
    establishmentId: P,
    supplierId: sup,
    invoiceNumber: "B2",
    invoiceDate: "2026-11-10",
    lines: [line("4.00", "5")],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Coût de sortie selon la méthode de valorisation", () => {
  it("dernier prix 4 €, CUMP 2,80 €, FIFO 2 € (couches les plus anciennes sorties d'abord)", async () => {
    expect((await level(P)).quantity!.toString()).toBe("25");
    const costs: string[] = [];
    for (const m of ["dernier_prix", "cump", "fifo"] as const) {
      await setValuationMethod(A.ctx, m);
      const t = await createTransfer(A.ctx, tr("5"));
      const got = (await getTransfer(A.ctx, t.id))!;
      costs.push(`${got.lines[0]!.line.unitCost}|${t.totalValue}`);
      // Coût des fiches techniques (organisation) : dernier prix payé, jamais le coût d'un transfert plus récent (2 € en FIFO).
      expect((await recipeItemOptions(A.ctx)).find((i) => i.id === beurre)!.price).toBe("4.000000");
      await cancelTransfer(A.ctx, t.id, "essai de méthode");
    }
    expect(costs).toEqual(["4.000000|20.0000", "2.800000|14.0000", "2.000000|10.0000"]);
    await setValuationMethod(A.ctx, "dernier_prix");
  });
});

describe("Transfert de Paris vers Lyon", () => {
  let id: string;
  it("sort 5 kg de Paris, entre 5 kg à Lyon, numéroté, audité, visible dans les mouvements", async () => {
    const t = await createTransfer(
      A.ctx,
      tr("5000", { lines: [{ itemId: beurre, quantity: "5000", unit: "g" }], comment: "Dépannage" }),
    );
    id = t.id;
    expect(t.number).toMatch(/^TR-2026-\d{4}$/);
    expect(t.totalValue).toBe("20.0000");
    const p = await level(P),
      l = await level(L);
    expect(p.quantity!.toString()).toBe("20");
    expect(p.transferredOut.toString()).toBe("5");
    expect(l.transferredIn.toString()).toBe("5");
    expect(l.quantity).toBeNull(); // aucun inventaire validé à Lyon : « Donnée manquante », jamais 0
    const moves = await productMovements(A.ctx, beurre, [P, L]);
    expect(moves.map((m) => m.kind)).toEqual(expect.arrayContaining(["transfert_sortie", "transfert_entree"]));
    const out = moves.find((m) => m.kind === "transfert_sortie" && m.href === `/stocks/transferts/${id}`)!;
    expect([out.quantity.toString(), out.cancelled]).toEqual(["-5", false]);
    expect(moves.filter((m) => m.kind === "transfert_sortie" && m.cancelled)).toHaveLength(3); // essais annulés, visibles et barrés
    expect((await listTransfers(A.ctx, [L])).map((r) => r.transfer.id)).toContain(id);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(audit.map((a) => a.action)).toEqual(["stock_transfer.create"]);
    expect(JSON.stringify(audit[0]!.after)).toMatch(/"method":"dernier_prix"/);
  });

  it("prix de transfert : utilisable pour Lyon, exclu des prix fournisseurs", async () => {
    const withT = await lastPricesUnchecked(A.ctx, [L], "2026-11-29", [beurre]);
    expect(withT.get(beurre)).toMatchObject({ source: "transfert", price: "4.000000" });
    expect(withT.get(beurre)!.supplier).toMatch(/Transfert depuis Transfert Paris/);
    expect(
      (await lastPricesUnchecked(A.ctx, [L], "2026-11-29", [beurre], db, { excludeTransfers: true })).has(beurre),
    ).toBe(false);
  });

  it("valeurs signées : −20 € à Paris, +20 € à Lyon, total nul", async () => {
    const v = await transferValuesByCategory(A.ctx, [P, L], nov);
    const by = (e: string) => v.filter((x) => x.establishmentId === e).map((x) => new D(x.amountHt).toFixed(2));
    expect(by(P)).toEqual(["-20.00"]);
    expect(by(L)).toEqual(["20.00"]);
  });

  it("écart théorique / réel de Paris : entrées = achats − transferts envoyés", async () => {
    const inv2 = (await createInventory(A.ctx, { establishmentId: P, countDate: "2026-11-20" })).id;
    await saveInventoryCounts(A.ctx, inv2, [{ itemId: beurre, quantity: "18" }]);
    await validateInventory(A.ctx, inv2);
    const gap = await theoreticalGap(A.ctx, inv1, inv2);
    const row = gap.rows.find((r) => r.item.id === beurre)!;
    expect(row.transfers.toString()).toBe("-5");
    expect(row.purchased.toString()).toBe("10"); // 15 achetés − 5 transférés
    expect(row.actual!.toString()).toBe("2"); // 10 + 10 − 18
  });

  it("K-123 : refusé le jour ou avant un inventaire validé (départ ou arrivée), accepté le lendemain, sans audit en cas de refus", async () => {
    const auditBefore = (
      await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "stock_transfer.create"))
    ).length;
    await expect(createTransfer(A.ctx, tr("1", { transferDate: "2026-11-20" }))).rejects.toThrow(
      /inventaire de Transfert Paris a déjà été validé le 20\/11\/2026.*au plus tôt le 21\/11\/2026/,
    );
    await expect(createTransfer(A.ctx, tr("1", { transferDate: "2026-11-19" }))).rejects.toThrow(
      /inventaire .* validé/,
    );
    // Inventaire validé côté arrivée (Paris) : refuse aussi, même si Lyon (départ) est libre.
    await expect(
      createTransfer(
        A.ctx,
        tr("1", { transferDate: "2026-11-20", fromEstablishmentId: L, toEstablishmentId: P, allowBeyondStock: true }),
      ),
    ).rejects.toThrow(/Transfert Paris a déjà été validé/);
    expect(
      (await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "stock_transfer.create"))).length,
    ).toBe(auditBefore);
    const ok = await createTransfer(A.ctx, tr("1", { transferDate: "2026-11-21" }));
    expect(ok.transferDate).toBe("2026-11-21");
    await cancelTransfer(A.ctx, ok.id, "test K-123");
  });

  it("le coût des marchandises du groupe ne change pas ; celui de chaque établissement si", async () => {
    const group = (await getOperatingResult(A.ctx, [P, L], nov)).costOfGoods.value;
    const paris = (await getOperatingResult(A.ctx, [P], nov)).costOfGoods.value;
    const lyon = (await getOperatingResult(A.ctx, [L], nov)).costOfGoods.value;
    await cancelTransfer(A.ctx, id, "contrôle du groupe");
    const groupAfter = (await getOperatingResult(A.ctx, [P, L], nov)).costOfGoods.value;
    const parisAfter = (await getOperatingResult(A.ctx, [P], nov)).costOfGoods.value;
    expect(group).toBe(groupAfter);
    expect(paris).not.toBe(parisAfter);
    expect(lyon).toBe("20.00");
    // Annulation : l'état d'avant revient, audit de l'annulation, impossible deux fois.
    expect((await level(P)).quantity!.toString()).toBe("25");
    expect((await level(L)).transferredIn.toString()).toBe("0");
    expect((await getTransfer(A.ctx, id))!.canCancel).toBe(false);
    await expect(cancelTransfer(A.ctx, id, "encore")).rejects.toThrow(/déjà annulé/);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(audit.map((a) => a.action).sort()).toEqual(["stock_transfer.cancel", "stock_transfer.create"]);
  });

  it("mouvement figé en base : ni modification, ni suppression, ni seconde annulation directe", async () => {
    await expect(
      db.update(schema.stockTransferLines).set({ quantity: "1" }).where(eq(schema.stockTransferLines.transferId, id)),
    ).rejects.toThrow();
    await expect(
      db.delete(schema.stockTransferLines).where(eq(schema.stockTransferLines.transferId, id)),
    ).rejects.toThrow();
    await expect(db.delete(schema.stockTransfers).where(eq(schema.stockTransfers.id, id))).rejects.toThrow();
    await expect(
      db.update(schema.stockTransfers).set({ totalValue: "1" }).where(eq(schema.stockTransfers.id, id)),
    ).rejects.toThrow();
  });
});

describe("Refus", () => {
  // Depuis K-123, les transferts sont datés après l'inventaire validé de Paris du 20/11 (stock compté : 18 kg).
  const tr = (quantity: string, extra: Record<string, unknown> = {}) => ({
    transferDate: "2026-11-25",
    fromEstablishmentId: P,
    toEstablishmentId: L,
    lines: [{ itemId: beurre, quantity, unit: "kg" }],
    ...extra,
  });
  it("même établissement, date future, stock insuffisant ou inconnu, coût inconnu, doublon", async () => {
    await expect(createTransfer(A.ctx, tr("1", { toEstablishmentId: P }))).rejects.toThrow(
      /deux établissements différents/,
    );
    await expect(createTransfer(A.ctx, tr("1", { transferDate: "2099-01-01" }))).rejects.toThrow(/futur/);
    await expect(createTransfer(A.ctx, tr("1000"))).rejects.toThrow(/demandés pour 18/);
    await expect(createTransfer(A.ctx, tr("1", { fromEstablishmentId: L, toEstablishmentId: P }))).rejects.toThrow(
      /stock inconnu/,
    );
    await expect(
      createTransfer(A.ctx, tr("1", { allowBeyondStock: true, lines: [{ itemId: sel, quantity: "1", unit: "kg" }] })),
    ).rejects.toThrow(/coût inconnu/);
    await expect(
      createTransfer(
        A.ctx,
        tr("1", {
          lines: [
            { itemId: beurre, quantity: "1", unit: "kg" },
            { itemId: beurre, quantity: "2", unit: "kg" },
          ],
        }),
      ),
    ).rejects.toThrow(/deux fois/);
    await expect(
      createTransfer(A.ctx, tr("1", { lines: [{ itemId: beurre, quantity: "1", unit: "L" }] })),
    ).rejects.toThrow(/unité L impossible/);
  });

  it("autre organisation, responsable limité à un seul des deux établissements, lecture seule", async () => {
    await expect(createTransfer(B.ctx, tr("1"))).rejects.toThrow();
    const t = await createTransfer(A.ctx, tr("1"));
    expect(await getTransfer(B.ctx, t.id)).toBeNull();
    await expect(cancelTransfer(B.ctx, t.id, "intrusion")).rejects.toThrow(/introuvable/);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [P] };
    await expect(createTransfer(restricted, tr("1"))).rejects.toThrow(PermissionDeniedError);
    await expect(cancelTransfer(restricted, t.id, "pas le droit")).rejects.toThrow(PermissionDeniedError);
    expect((await getTransfer(restricted, t.id))!.canCancel).toBe(false);
    const elsewhere: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [] };
    await expect(getTransfer(elsewhere, t.id)).rejects.toThrow(PermissionDeniedError);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(createTransfer(viewer, tr("1"))).rejects.toThrow(PermissionDeniedError);
    expect((await getTransfer(viewer, t.id))!.canCancel).toBe(false);
  });

  it("K-123 : un inventaire validé de l'établissement d'arrivée refuse un transfert antérieur", async () => {
    const invL = (await createInventory(A.ctx, { establishmentId: L, countDate: "2026-11-26" })).id;
    await saveInventoryCounts(A.ctx, invL, [{ itemId: beurre, quantity: "1" }]);
    await validateInventory(A.ctx, invL);
    await expect(createTransfer(A.ctx, tr("1", { transferDate: "2026-11-26" }))).rejects.toThrow(
      /inventaire de Transfert Lyon a déjà été validé le 26\/11\/2026/,
    );
    // Autre organisation : refusée dès l'accès aux établissements (avant tout contrôle d'inventaire).
    await expect(createTransfer(B.ctx, tr("1", { transferDate: "2026-11-27" }))).rejects.toThrow(PermissionDeniedError);
    // Un inventaire d'une autre organisation sur ce même établissement ne peut plus exister : la base le refuse (C12-007).
    await expect(
      db.insert(schema.inventories).values({
        organizationId: B.ctx.organizationId,
        establishmentId: L,
        countDate: "2026-11-28",
        status: "validated",
        createdBy: B.ctx.userId,
      }),
    ).rejects.toMatchObject({ cause: { constraint: "inventories_establishment_id_org_fk" } });
    const ok = await createTransfer(A.ctx, tr("1", { transferDate: "2026-11-28" }));
    expect(ok.transferDate).toBe("2026-11-28");
    await cancelTransfer(A.ctx, ok.id, "test isolation K-123");
  });

  it("un établissement ayant des transferts ne peut pas être supprimé", async () => {
    const preview = await previewEstablishmentDeletion(A.ctx, L);
    expect(preview.blockers.join(" ")).toMatch(/transferts de stock avec un autre établissement \(\d+\)/);
  });
});

describe("Transferts simultanés et transfert daté d'avant (audit 360° Achats, tour 3)", () => {
  it("deux transferts en même temps ne sortent pas deux fois le même stock ; le stock d'aujourd'hui compte aussi", async () => {
    const day = "2026-11-28";
    const inStock = (await level(P, day)).quantity!;
    expect(inStock.gt(0)).toBe(true);
    const all = tr(inStock.toString(), { transferDate: day });
    const both = await Promise.allSettled([createTransfer(A.ctx, all), createTransfer(A.ctx, all)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await level(P, day)).quantity!.toString()).toBe("0");
    // La veille, le stock y était encore : refusé quand même, il est sorti depuis.
    const before = tr("1", { transferDate: "2026-11-27" });
    await expect(createTransfer(A.ctx, before)).rejects.toThrow(/n'en reste que 0 kg aujourd'hui/);
    await createTransfer(A.ctx, { ...before, allowBeyondStock: true });
  });
});
