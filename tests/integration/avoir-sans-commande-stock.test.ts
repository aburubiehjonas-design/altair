import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { cancelLoss } from "@/lib/services/purchasing/stocks-pertes";
import { productMovements, purchasedQuantitiesUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Avoir d'une facture sans commande : le stock ne baisse que si la marchandise part, et une seule fois (CMD-346). */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string;
type Reason = "erreur_prix" | "abime" | "erreur_quantite";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avoir libre");
  const co = await createCompany(A.ctx, { legalName: "Avoir libre SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avoir libre Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur" })).id;
});
afterAll(async () => {
  await pool.end();
});

let n = 0;
/** 5 comptés le 1er, 20 facturés le 10 ; puis une demande d'avoir et son avoir le 12. */
async function credited(name: string, reason: Reason, quantity: string, unitPriceHt: string, removeFromStock = false) {
  const item = (await createProduct(A.ctx, { name, unit: "kg", category: "food", catalogPriceHt: "2" })).id;
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2025-12-01" })
    .where(and(eq(schema.purchaseItems.id, item), eq(schema.purchaseItems.organizationId, A.ctx.organizationId)));
  n += 1;
  const month = String(n).padStart(2, "0");
  const day = (d: string) => `2026-${month}-${d}`;
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: day("01") })).id;
  await saveInventoryCounts(A.ctx, inv, [{ itemId: item, quantity: "5" }]);
  await validateInventory(A.ctx, inv);
  const line = { label: name, category: "food" as const, unit: "kg" as const, vatRate: "5,5", trackPrice: true };
  const invoice = await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: `F-${n}`,
    invoiceDate: day("10"),
    lines: [{ ...line, quantity: "20", unitPriceHt: "2.50" }],
  });
  const request = await createCreditRequest(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    requestDate: day("11"),
    invoiceId: invoice.id,
    removeFromStock,
    lines: [{ itemId: item, label: name, unit: "kg", category: "food", reason, quantity, unitPriceHt }],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    kind: "credit_note",
    creditRequestId: request.id,
    invoiceNumber: `AV-${n}`,
    invoiceDate: day("12"),
    lines: [{ ...line, quantity, unitPriceHt }],
  });
  const level = async () =>
    (await stockLevels(A.ctx, est, { asOf: day("28") })).find((r) => r.item.id === item)!.quantity!.toString();
  return { item, level, day };
}

describe("avoir sans commande et stock", () => {
  it("prix facturé trop cher : l'argent revient, la marchandise reste", async () => {
    const { item, level, day } = await credited("Tomates", "erreur_prix", "20", "0.50");
    expect(await level()).toBe("25");
    const bought = await purchasedQuantitiesUnchecked(A.ctx, [est], day("01"), day("28"));
    expect(bought.quantity.get(item)!.toString()).toBe("20");
    expect((await productMovements(A.ctx, item, [est])).map((m) => m.kind)).toEqual(["achat", "inventaire"]);
  });

  it("produit abîmé déjà retiré du stock par la demande : compté une seule fois, et de nouveau si la perte est annulée", async () => {
    const { item, level } = await credited("Fraises", "abime", "4", "2.50", true);
    expect(await level()).toBe("21");
    const [loss] = await db
      .select({ id: schema.stockLosses.id })
      .from(schema.stockLosses)
      .where(and(eq(schema.stockLosses.itemId, item), eq(schema.stockLosses.organizationId, A.ctx.organizationId)));
    await cancelLoss(A.ctx, loss!.id, "Perte saisie par erreur");
    // La perte n'existe plus : l'avoir porte seul le retour de la marchandise.
    expect(await level()).toBe("21");
  });

  it("produit rendu sans retrait, ou facturé sans être livré : l'avoir baisse le stock", async () => {
    expect(await (await credited("Melons", "abime", "4", "2.50")).level()).toBe("21");
    expect(await (await credited("Citrons", "erreur_quantite", "2", "2.50")).level()).toBe("23");
  });
});
