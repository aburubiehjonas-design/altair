import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { D } from "@/lib/finance";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { cancelLoss, recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { lossCloseReasons, lotsSettledByLoss } from "@/lib/services/haccp/stock-expiry-auto";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, beurre: string, l1: string, l2: string, l3: string, l4: string;
const L = schema.stockExpiryLots;
const lot = async (id: string) => (await db.select().from(L).where(eq(L.id, id)))[0]!;
const audits = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.action, action), eq(schema.auditLog.organizationId, A.ctx.organizationId)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lots auto");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Lots SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lots Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Crémerie" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [
      {
        label: "Beurre",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "8.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  beurre = (await listItems(A.ctx)).find((i) => i.name === "Beurre")!.id;
  const add = async (expiresOn: string, receivedOn: string, quantity: string, kind: "dlc" | "ddm" = "dlc") =>
    (await addExpiryLot(A.ctx, { establishmentId: est, itemId: beurre, kind, expiresOn, receivedOn, quantity })).id;
  l1 = await add("2026-11-10", "2026-11-01", "3");
  l2 = await add("2026-11-20", "2026-11-05", "4");
  l3 = await add("2026-12-20", "2026-11-15", "5");
  l4 = await add("2026-12-28", "2026-11-27", "6");
});
afterAll(async () => {
  await pool.end();
});

describe("Perte « péremption » : clôture automatique des lots périmés", () => {
  it("règle pure : seuls les lots périmés, du plus ancien, à hauteur de la quantité ; DDM du jour pas encore périmée", () => {
    const lots = [
      { kind: "dlc", expiresOn: "2026-11-20", receivedOn: "2026-11-05", quantity: "4" },
      { kind: "dlc", expiresOn: "2026-11-10", receivedOn: "2026-11-01", quantity: "3" },
      { kind: "ddm", expiresOn: "2026-11-21", receivedOn: "2026-11-01", quantity: "9" },
    ];
    expect(lotsSettledByLoss(lots, new D("2"), "2026-11-21").map((l) => l.expiresOn)).toEqual(["2026-11-10"]);
    expect(lotsSettledByLoss(lots, new D("5"), "2026-11-21").map((l) => l.expiresOn)).toEqual([
      "2026-11-10",
      "2026-11-20",
    ]);
    expect(lotsSettledByLoss(lots, new D("50"), "2026-11-21")).toHaveLength(2);
    expect(lotsSettledByLoss(lots, new D("5"), "2026-11-09")).toEqual([]);
  });

  it("CA01-08 : un lot jeté en partie dit combien, et demande de vérifier le reste", () => {
    const why = (kg: string) =>
      lossCloseReasons([{ quantity: "2.000" }, { quantity: "3.000" }], new D(kg), "kg").map((x) => x.why);
    expect(why("5")).toEqual(["jeté, perte déclarée", "jeté, perte déclarée"]);
    expect(why("2.5")).toEqual([
      "jeté, perte déclarée",
      "jeté 0,5 kg sur 3 kg reçus, perte déclarée ; vérifier qu'il n'en reste pas",
    ]);
  });

  it("la perte clôt les lots qu'elle solde ; son annulation les rouvre ; un autre motif ne clôt rien", async () => {
    const loss = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: beurre,
      lossDate: "2026-11-21",
      quantity: "5",
      unit: "kg",
      reason: "peremption",
    });
    expect([...loss.closedLots].sort()).toEqual([l1, l2].sort());
    expect(await lot(l1)).toMatchObject({ closedReason: "perte", lossId: loss.id });
    expect((await lot(l3)).closedAt).toBeNull();
    expect((await audits("stock.expiry_lot.auto_close")).length).toBe(2);
    expect(((await audits("loss.create"))[0]!.after as { closedLots: string[] }).closedLots).toEqual(loss.closedLots);

    await expect(cancelLoss(B.ctx, loss.id, "erreur de saisie")).rejects.toThrow();
    expect((await lot(l1)).closedAt).not.toBeNull();
    await cancelLoss(A.ctx, loss.id, "erreur de saisie");
    expect(await lot(l1)).toMatchObject({ closedAt: null, closedReason: null, lossId: null });
    expect((await lot(l2)).closedAt).toBeNull();
    expect((await audits("stock.expiry_lot.reopen")).length).toBe(2);

    const casse = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: beurre,
      lossDate: "2026-11-21",
      quantity: "5",
      unit: "kg",
      reason: "casse",
    });
    expect(casse.closedLots).toEqual([]);
    await cancelLoss(A.ctx, casse.id, "test");
  });
});

describe("Inventaire validé : clôture automatique des lots écoulés", () => {
  it("le stock compté couvre les lots récents ; les anciens sont clos « écoulé » ; un lot reçu après le comptage n'est pas touché", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-25" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "4" }]);
    await validateInventory(A.ctx, inv);
    expect(await lot(l1)).toMatchObject({ closedReason: "ecoule" });
    expect(await lot(l2)).toMatchObject({ closedReason: "ecoule" });
    expect((await lot(l3)).closedAt).toBeNull();
    expect((await lot(l4)).closedAt).toBeNull();
    const a = (await audits("inventory.validate")).at(-1)!.after as { closedLots: string[] };
    expect(a.closedLots.sort()).toEqual([l1, l2].sort());
  });
});
