import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { cancelInvoice, createInvoice, createSupplier } from "@/lib/services/purchases";
import { createInventory, getRecipe, saveInventoryCounts, saveRecipe, validateInventory } from "@/lib/services/stock";
import {
  cancelLoss, createProduct, getProduct, listLosses, productMovements, productVocabulary, recordLoss, saveStockSettings, setProductArchived, stockLevels, updateProduct,
} from "@/lib/services/products";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, farine: string, creme: string;
const line = (label: string, price: string, extra: Record<string, unknown> = {}) => ({ label, category: "food" as const, quantity: "10", unit: "kg" as const, unitPriceHt: price, vatRate: "5,5", trackPrice: true, ...extra });
const row = async (ctx: AccessContext, e: string, id: string, asOf?: string) => (await stockLevels(ctx, e, { asOf })).find((r) => r.item.id === id)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Produit");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Produit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Produit Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Produit Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
});
afterAll(async () => { await pool.end(); });

describe("Fiche produit", () => {
  it("crée un produit sans facture, avec prix catalogue utilisé à défaut de facture", async () => {
    const p = await createProduct(A.ctx, { name: "Farine T55", unit: "kg", category: "food", family: "Épicerie", storageZone: "Réserve sèche", packLabel: "Sac", packSize: "25", defaultSupplierId: sup, supplierRef: "F55", catalogPriceHt: "0,95" });
    farine = p.id;
    expect(p.packSize).toBe("25.0000");
    expect(p.catalogPriceDate).not.toBeNull();
    creme = (await createProduct(A.ctx, { name: "Crème 35 %", unit: "L", category: "food" })).id;
    await expect(createProduct(A.ctx, { name: "farine t55", unit: "kg", category: "food" })).rejects.toThrow(/déjà ce nom/);
    await expect(createProduct(A.ctx, { name: "X", unit: "kg", category: "food" })).rejects.toThrow();
    await expect(createProduct(A.ctx, { name: "Sucre", unit: "kg", category: "food", packSize: "0" })).rejects.toThrow(/conditionnement/);
    expect(await productVocabulary(A.ctx)).toEqual({ families: ["Épicerie"], zones: ["Réserve sèche"] });
    const r = await saveRecipe(A.ctx, null, { name: "Pâte", course: "preparation", portions: "1", lines: [{ itemId: farine, quantity: "500", unit: "g" }] });
    const got = (await getRecipe(A.ctx, r.id))!;
    expect(got.cost.totalCost!.round().toFixed()).toBe("0.48"); // 0,5 × 0,95
    expect(got.lines[0]!.price!.source).toBe("catalogue");
  });

  it("fige l'unité dès qu'un produit est utilisé, isole les organisations", async () => {
    await updateProduct(A.ctx, creme, { name: "Crème 35 %", unit: "cl", category: "food" }); // pas encore utilisé
    await updateProduct(A.ctx, creme, { name: "Crème liquide 35 %", unit: "L", category: "food" });
    await expect(updateProduct(A.ctx, farine, { name: "Farine T55", unit: "g", category: "food" })).rejects.toThrow(/ne peut plus changer/);
    expect((await getProduct(A.ctx, farine))?.used).toBe(true);
    expect(await getProduct(B.ctx, farine)).toBeNull();
    await expect(updateProduct(B.ctx, farine, { name: "Vol", unit: "kg", category: "food" })).rejects.toThrow(/introuvable/);
    await expect(createProduct(B.ctx, { name: "Pirate", unit: "kg", category: "food", defaultSupplierId: sup })).rejects.toThrow(/Fournisseur introuvable/);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(createProduct(viewer, { name: "Non", unit: "kg", category: "food" })).rejects.toThrow(PermissionDeniedError);
  });
});

describe("Stock en continu", () => {
  it("donnée manquante sans inventaire, puis inventaire + achats − pertes, seuils et quantité à commander", async () => {
    expect((await row(A.ctx, est, farine)).quantity).toBeNull();
    expect((await row(A.ctx, est, farine)).status).toBe("inconnu");
    await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, invoiceNumber: "M0", invoiceDate: "2026-11-01", lines: [line("Farine T55", "1.00", { quantity: "50" })] }); // avant inventaire : ignoré
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-02" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: farine, quantity: "20" }]);
    await validateInventory(A.ctx, inv);
    await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, invoiceNumber: "M1", invoiceDate: "2026-11-05", lines: [line("Farine T55", "1.10", { quantity: "25" })] });
    await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, kind: "credit_note", invoiceNumber: "AV1", invoiceDate: "2026-11-06", lines: [line("Farine T55", "1.10", { quantity: "5" })] });
    const cancelled = await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, invoiceNumber: "M2", invoiceDate: "2026-11-07", lines: [line("Farine T55", "1.10", { quantity: "100" })] });
    await cancelInvoice(A.ctx, { id: cancelled.id, reason: "erreur" });
    await createInvoice(A.ctx, { establishmentId: est2, supplierId: sup, invoiceNumber: "L1", invoiceDate: "2026-11-07", lines: [line("Farine T55", "1.10", { quantity: "100" })] });
    const loss = await recordLoss(A.ctx, { establishmentId: est, itemId: farine, lossDate: "2026-11-08", quantity: "1500", unit: "g", reason: "casse", comment: "Sac percé" });
    expect([loss.quantity, loss.value]).toEqual(["1.5000", "1.6500"]); // au dernier prix facture 1,10
    await saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "40", targetStock: "60" }, { itemId: creme, minStock: "", targetStock: "" }]);
    const r = await row(A.ctx, est, farine, "2026-11-30");
    expect(r.quantity!.toString()).toBe("38.5"); // 20 + 25 − 5 − 1,5
    expect(r.status).toBe("sous_minimum");
    expect(r.toOrder!.toString()).toBe("21.5");
    expect(r.value!.toFixed()).toBe("42.35"); // 38,5 × 1,10
    expect(r.price!.source).toBe("facture");
    expect(r.lastMovement).toBe("2026-11-08");
    expect((await row(A.ctx, est, creme, "2026-11-30")).quantity!.toString()).toBe("0"); // non compté = 0
    expect((await row(A.ctx, est, creme, "2026-11-30")).status).toBe("rupture");
    expect((await row(A.ctx, est, farine, "2026-11-05")).quantity!.toString()).toBe("45"); // à une date passée
    await expect(saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "10", targetStock: "5" }])).rejects.toThrow(/cible/);
    const moves = await productMovements(A.ctx, farine, [est]);
    expect(moves.map((m) => m.kind)).toEqual(["perte", "achat", "avoir", "achat", "inventaire", "achat"]);
    expect(moves[1]!.cancelled).toBe(true);

    await cancelLoss(A.ctx, loss.id, "doublon");
    expect((await row(A.ctx, est, farine, "2026-11-30")).quantity!.toString()).toBe("40");
    await expect(cancelLoss(A.ctx, loss.id, "encore")).rejects.toThrow(/déjà annulée/);
    await expect(db.update(schema.stockLosses).set({ quantity: "9" }).where(eq(schema.stockLosses.id, loss.id))).rejects.toThrow();
    await expect(db.delete(schema.stockLosses).where(eq(schema.stockLosses.id, loss.id))).rejects.toThrow();
  });

  it("pertes : contrôles, synthèse par motif, périmètre et permissions", async () => {
    await expect(recordLoss(A.ctx, { establishmentId: est, itemId: farine, lossDate: "2026-11-10", quantity: "1", unit: "L", reason: "casse" })).rejects.toThrow(/impossible/);
    await expect(recordLoss(A.ctx, { establishmentId: est, itemId: farine, lossDate: "2099-01-01", quantity: "1", unit: "kg", reason: "casse" })).rejects.toThrow(/futur/);
    await expect(recordLoss(A.ctx, { establishmentId: est, itemId: farine, lossDate: "2026-11-10", quantity: "0", unit: "kg", reason: "casse" })).rejects.toThrow();
    await recordLoss(A.ctx, { establishmentId: est, itemId: farine, lossDate: "2026-11-10", quantity: "2", unit: "kg", reason: "peremption" });
    await recordLoss(A.ctx, { establishmentId: est, itemId: creme, lossDate: "2026-11-10", quantity: "50", unit: "cl", reason: "peremption" }); // sans prix
    const l = await listLosses(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" });
    expect(l.total.toFixed()).toBe("2.20");
    expect(l.unvalued).toBe(1);
    expect(l.byReason.map((r) => [r.reason, r.count])).toEqual([["peremption", 2]]);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(stockLevels(restricted, est)).rejects.toThrow();
    await expect(recordLoss(restricted, { establishmentId: est, itemId: farine, lossDate: "2026-11-10", quantity: "1", unit: "kg", reason: "casse" })).rejects.toThrow();
    await expect(recordLoss(B.ctx, { establishmentId: est, itemId: farine, lossDate: "2026-11-10", quantity: "1", unit: "kg", reason: "casse" })).rejects.toThrow();
    await setProductArchived(A.ctx, creme, true);
    expect((await stockLevels(A.ctx, est)).map((r) => r.item.id)).not.toContain(creme);
  });
});
