import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { cancelInvoice, createInvoice, createSupplier } from "@/lib/services/purchases";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/stock";
import { createProduct, stockLevels } from "@/lib/services/products";
import { createOrder, getOrder, receiveOrder, saveOrderDraft, sendOrder } from "@/lib/services/orders";
import {
  closeCreditRequest, createCreditRequest, creditRequestEmailText, creditRequestsFor, getCreditRequest, listCreditRequests, markCreditRequestSent, pendingTotal, suggestionsFromInvoice, suggestionsFromOrder,
} from "@/lib/services/credit-requests";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, other: string, lait: string, oeufs: string, po: string;
const level = async (itemId: string) => (await stockLevels(A.ctx, est, { asOf: "2026-11-30" })).find((r) => r.item.id === itemId)!.quantity!.toString();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avoir");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Avoir SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avoir Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Martin", email: "avoirs@exemple.fr" })).id;
  other = (await createSupplier(A.ctx, { name: "Épicerie Fine" })).id;
  lait = (await createProduct(A.ctx, { name: "Lait entier", unit: "L", category: "food", defaultSupplierId: sup, catalogPriceHt: "1,10", supplierRef: "LT-1" })).id;
  oeufs = (await createProduct(A.ctx, { name: "Œufs", unit: "pièce", category: "food", defaultSupplierId: sup, catalogPriceHt: "0,25" })).id;
  await db.update(schema.purchaseItems).set({ catalogPriceDate: "2026-10-01" }).where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId));
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-01" })).id;
  await saveInventoryCounts(A.ctx, inv, [{ itemId: lait, quantity: "4" }, { itemId: oeufs, quantity: "30" }]);
  await validateInventory(A.ctx, inv);
  po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
  await saveOrderDraft(A.ctx, po, { expectedDate: "2026-11-20", lines: [{ itemId: lait, amount: "24", unitPriceHt: "1.10" }, { itemId: oeufs, amount: "90", unitPriceHt: "0.25" }] });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  await receiveOrder(A.ctx, po, { receivedDate: "2026-11-21", deliveryNoteNumber: "BL-9", lines: [
    { lineId: o.lines[0]!.line.id, receivedQuantity: "18", receivedUnitPriceHt: "1.15" }, { lineId: o.lines[1]!.line.id, receivedQuantity: "90", receivedUnitPriceHt: "0.25" }] });
});
afterAll(async () => { await pool.end(); });

describe("Demande d'avoir depuis une réception", () => {
  let id: string;
  it("propose les écarts : manquant au prix commandé, hausse de prix sur la quantité livrée", async () => {
    const s = (await suggestionsFromOrder(A.ctx, po))!;
    expect(s.suggestions.map((x) => [x.label, x.reason, x.quantity, x.unitPriceHt])).toEqual([
      ["Lait entier", "manquant", "6", "1.1"], ["Lait entier", "erreur_prix", "18", "0.05"]]);
    expect(s.received.map((x) => x.label)).toEqual(["Lait entier", "Œufs"]);
  });

  it("crée la demande numérotée, montants au centime, liée à la commande ; contrôles", async () => {
    const r = await createCreditRequest(A.ctx, { establishmentId: est, supplierId: sup, requestDate: "2026-11-22", purchaseOrderId: po, comment: "Merci",
      lines: [{ itemId: lait, label: "Lait entier", unit: "L", reason: "manquant", quantity: "6", unitPriceHt: "1,10" }, { itemId: lait, label: "Lait entier", unit: "L", reason: "erreur_prix", quantity: "18", unitPriceHt: "0.05" }] });
    id = r.id;
    expect([r.number, r.totalHt, r.status]).toEqual(["DA-2026-0001", "7.5000", "open"]); // 6,60 + 0,90
    expect((await creditRequestsFor(A.ctx, { orderId: po })).map((x) => x.number)).toEqual(["DA-2026-0001"]);
    await expect(createCreditRequest(A.ctx, { establishmentId: est, supplierId: other, requestDate: "2026-11-22", purchaseOrderId: po, lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }] })).rejects.toThrow(/même fournisseur/);
    await expect(createCreditRequest(A.ctx, { establishmentId: est, supplierId: sup, requestDate: "2099-01-01", lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }] })).rejects.toThrow(/futur/);
    await expect(createCreditRequest(A.ctx, { establishmentId: est, supplierId: sup, requestDate: "2026-11-22", lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "0", unitPriceHt: "1" }] })).rejects.toThrow(/supérieur à 0/);
    // Aucune incidence sur le stock.
    expect(await level(lait)).toBe("22");
  });

  it("e-mail prérempli, envoi, avoir saisi : demande soldée, stock inchangé ; annulation de l'avoir = demande rouverte", async () => {
    const full = (await getCreditRequest(A.ctx, id))!;
    const mail = creditRequestEmailText(full, "Le Bistrot");
    expect(mail.subject).toContain("DA-2026-0001");
    expect(mail.body).toContain("Lait entier (réf. LT-1) : produit manquant, 6 L × 1,1 € = 6,60 € HT");
    expect(mail.body).toContain("BL BL-9");
    await markCreditRequestSent(A.ctx, id);
    await expect(markCreditRequestSent(A.ctx, id)).rejects.toThrow(/envoyée/);
    await expect(createInvoice(A.ctx, { establishmentId: est, supplierId: sup, kind: "invoice", invoiceNumber: "X", invoiceDate: "2026-11-25", creditRequestId: id,
      lines: [{ label: "Lait entier", category: "food", quantity: "6", unit: "L", unitPriceHt: "1.10", vatRate: "5,5", trackPrice: true }] })).rejects.toThrow(/Seul un avoir/);
    const cn = await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, kind: "credit_note", invoiceNumber: "AV-1", invoiceDate: "2026-11-25", creditRequestId: id,
      lines: [{ label: "Lait entier", category: "food", quantity: "6", unit: "L", unitPriceHt: "1.10", vatRate: "5,5", trackPrice: true }] });
    const after = (await getCreditRequest(A.ctx, id))!;
    expect([after.req.status, after.req.creditedHt, after.gap?.toFixed(), after.creditNote?.number]).toEqual(["accepted", "6.6000", "-0.90", "AV-1"]);
    expect(await level(lait)).toBe("22"); // l'avoir d'une livraison réceptionnée ne recompte pas le stock
    await expect(createInvoice(A.ctx, { establishmentId: est, supplierId: sup, kind: "credit_note", invoiceNumber: "AV-2", invoiceDate: "2026-11-25", creditRequestId: id,
      lines: [{ label: "Lait entier", category: "food", quantity: "1", unit: "L", unitPriceHt: "1", vatRate: "5,5", trackPrice: false }] })).rejects.toThrow(/soldée/);
    await cancelInvoice(A.ctx, { id: cn.id, reason: "Erreur de saisie" });
    expect((await getCreditRequest(A.ctx, id))!.req.status).toBe("sent");
    expect(pendingTotal(await listCreditRequests(A.ctx, [est], { status: "ouvertes" })).toFixed()).toBe("7.50");
  });

  it("refus : figée en base, lignes jamais modifiables", async () => {
    await closeCreditRequest(A.ctx, id, "refused", "Hors délai");
    await expect(closeCreditRequest(A.ctx, id, "cancelled", "Encore")).rejects.toThrow(/refusée/);
    await expect(db.update(schema.creditRequests).set({ status: "sent" }).where(eq(schema.creditRequests.id, id))).rejects.toThrow();
    await expect(db.update(schema.creditRequestLines).set({ note: "x" }).where(eq(schema.creditRequestLines.requestId, id))).rejects.toThrow();
    await expect(db.delete(schema.creditRequests).where(eq(schema.creditRequests.id, id))).rejects.toThrow();
  });
});

describe("Retrait du stock (retour fournisseur)", () => {
  it("retire la marchandise abîmée du stock, la remet si la demande est annulée", async () => {
    expect(await level(oeufs)).toBe("120");
    await expect(createCreditRequest(A.ctx, { establishmentId: est, supplierId: sup, requestDate: "2026-11-22", removeFromStock: true,
      lines: [{ itemId: lait, label: "Lait entier", unit: "L", reason: "manquant", quantity: "1", unitPriceHt: "1" }] })).rejects.toThrow(/Aucune ligne/);
    const r = await createCreditRequest(A.ctx, { establishmentId: est, supplierId: sup, requestDate: "2026-11-22", purchaseOrderId: po, removeFromStock: true,
      lines: [{ itemId: oeufs, label: "Œufs", unit: "pièce", reason: "abime", quantity: "12", unitPriceHt: "0.25", note: "Plateau écrasé" }] });
    expect(r.number).toBe("DA-2026-0002");
    expect(await level(oeufs)).toBe("108");
    const d = (await getCreditRequest(A.ctx, r.id))!;
    expect(d.removed).toHaveLength(1);
    const [loss] = await db.select().from(schema.stockLosses).where(eq(schema.stockLosses.creditRequestId, r.id));
    expect([loss!.reason, loss!.value, loss!.comment]).toEqual(["retour_fournisseur", "3.0000", "Demande d'avoir DA-2026-0002"]);
    await closeCreditRequest(A.ctx, r.id, "cancelled", "Fournisseur repasse demain");
    expect(await level(oeufs)).toBe("120");
  });

  it("depuis une facture : lignes proposées, commande héritée de la facture", async () => {
    const inv = await createInvoice(A.ctx, { establishmentId: est, supplierId: other, invoiceNumber: "EF-1", invoiceDate: "2026-11-23",
      lines: [{ label: "Sel fin", category: "food", quantity: "5", unit: "kg", unitPriceHt: "0.80", vatRate: "5,5", trackPrice: true }] });
    const s = (await suggestionsFromInvoice(A.ctx, inv.id))!;
    expect(s.received.map((x) => [x.label, x.quantity, x.unitPriceHt])).toEqual([["Sel fin", "5", "0.8"]]);
    const r = await createCreditRequest(A.ctx, { establishmentId: est, supplierId: other, requestDate: "2026-11-23", invoiceId: inv.id,
      lines: [{ itemId: s.received[0]!.itemId, label: "Sel fin", unit: "kg", reason: "erreur_quantite", quantity: "1", unitPriceHt: "0.80" }] });
    expect([r.invoiceId, r.purchaseOrderId]).toEqual([inv.id, null]);
    expect((await creditRequestsFor(A.ctx, { invoiceId: inv.id })).length).toBe(1);
  });
});

describe("Isolation et permissions", () => {
  it("autre organisation, lecture seule, périmètre", async () => {
    const [any] = await listCreditRequests(A.ctx, [est]);
    expect(await getCreditRequest(B.ctx, any!.req.id)).toBeNull();
    expect(await suggestionsFromOrder(B.ctx, po)).toBeNull();
    await expect(createCreditRequest(B.ctx, { establishmentId: est, supplierId: sup, requestDate: "2026-11-22", lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }] })).rejects.toThrow();
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect(await getCreditRequest(viewer, any!.req.id)).not.toBeNull();
    await expect(createCreditRequest(viewer, { establishmentId: est, supplierId: sup, requestDate: "2026-11-22", lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }] })).rejects.toThrow(PermissionDeniedError);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [] };
    await expect(getCreditRequest(restricted, any!.req.id)).rejects.toThrow();
  });
});
