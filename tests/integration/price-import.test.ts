import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchases";
import { createProduct, getProduct } from "@/lib/services/products";
import { getRecipe, saveRecipe } from "@/lib/services/stock";
import { applyPriceList, previewPriceList, recentPriceChanges } from "@/lib/services/price-import";
import { extractPriceRows, readTable } from "@/lib/imports/price-list";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, beurre: string, creme: string, lait: string;
const csv = (s: string) => extractPriceRows(readTable("tarifs.csv", new TextEncoder().encode(s))).rows;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tarif");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Tarif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tarif Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", defaultSupplierId: sup, supplierRef: "B01" })).id;
  creme = (await createProduct(A.ctx, { name: "Crème liquide 35 %", unit: "L", category: "food", packLabel: "Carton", packSize: "6" })).id;
  lait = (await createProduct(A.ctx, { name: "Lait entier", unit: "L", category: "food", catalogPriceHt: "1,00" })).id;
  await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, invoiceNumber: "C1", invoiceDate: "2026-11-01", lines: [{ label: "Beurre doux", category: "food", quantity: "5", unit: "kg", unitPriceHt: "8.00", vatRate: "5,5", trackPrice: true }] });
});
afterAll(async () => { await pool.end(); });

describe("Import de mercuriale", () => {
  it("rapproche par référence puis par désignation, calcule les variations et signale > 20 %", async () => {
    const rows = csv("Réf;Désignation;Prix HT\nB01;BEURRE DOUX AOP;10,00\n;crème liquide 35 %;5,40\n;Lait entier;1,05\nX9;Truffe;900\n");
    const p = await previewPriceList(A.ctx, sup, rows, "unit");
    expect(p.map((l) => [l.item?.name ?? null, l.matchedBy, l.newPrice, l.oldPrice, l.variation?.toString() ?? null, l.status])).toEqual([
      ["Beurre doux", "ref", "10", "8.000000", "25", "hausse_forte"],
      ["Crème liquide 35 %", "name", "5.4", null, null, "nouveau"],
      ["Lait entier", "name", "1.05", "1.000000", "5", "hausse"],
      [null, null, "900", null, null, "non_reconnu"],
    ]);
    const packs = await previewPriceList(A.ctx, sup, rows, "pack");
    expect(packs[1]!.newPrice).toBe("0.9"); // 5,40 € le carton de 6 L
    expect(packs[0]!.status).toBe("sans_colis");
  });

  it("applique les prix, rattache le fournisseur, historise et recalcule les fiches au prix du jour", async () => {
    const r = await saveRecipe(A.ctx, null, { name: "Beurre blanc", course: "preparation", portions: "1", lines: [{ itemId: beurre, quantity: "1", unit: "kg" }] });
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("8.00");
    const res = await applyPriceList(A.ctx, sup, { fileName: "tarifs.csv", effectiveDate: "2026-11-20", lines: [{ itemId: beurre, priceHt: "10", ref: "B01" }, { itemId: creme, priceHt: "0.9", ref: "C35" }] });
    expect(res).toEqual({ applied: 2, increases: 1, strongIncreases: 1 });
    const c = (await getProduct(A.ctx, creme))!;
    expect(c.item.catalogPriceHt).toBe("0.900000");
    expect(c.item.defaultSupplierId).toBe(sup);
    expect(c.item.supplierRef).toBe("C35");
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("10.00"); // mercuriale plus récente que la facture
    const h = await recentPriceChanges(A.ctx, { since: "2026-01-01" });
    expect(h.find((x) => x.item.id === beurre)!.variation!.toString()).toBe("25");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "price_list.apply"));
    expect(audit.length).toBe(1);
  });

  it("isole les organisations et contrôle les droits", async () => {
    await expect(previewPriceList(B.ctx, sup, [], "unit")).rejects.toThrow(/Fournisseur introuvable/);
    const bSup = (await createSupplier(B.ctx, { name: "Pirate" })).id;
    await expect(applyPriceList(B.ctx, bSup, { fileName: "", effectiveDate: "2026-11-20", lines: [{ itemId: beurre, priceHt: "1" }] })).rejects.toThrow(/Produit introuvable/);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(previewPriceList(viewer, sup, [], "unit")).rejects.toThrow(PermissionDeniedError);
    await expect(applyPriceList(A.ctx, sup, { fileName: "", effectiveDate: "2026-11-20", lines: [] })).rejects.toThrow(/Aucune ligne/);
  });
});
