import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { supplierComment } from "@/lib/purchasing/order-note";
import { unpricedNote } from "@/lib/purchasing/unpriced-note";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, setProductArchived } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, reorderOrder } from "@/lib/services/purchasing/orders-lecture";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, lait: string, oeufs: string, beurre: string, po: string, draft: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recommande");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Recommande SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Recommande Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Martin" })).id;
  lait = (
    await createProduct(A.ctx, {
      name: "Lait entier",
      unit: "L",
      category: "food",
      packLabel: "Pack",
      packSize: "6",
      defaultSupplierId: sup,
      catalogPriceHt: "1,10",
    })
  ).id;
  oeufs = (await createProduct(A.ctx, { name: "Œufs", unit: "pièce", category: "food", defaultSupplierId: sup })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "9",
    })
  ).id;
  po = (
    await createOrder(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      expectedDate: "2026-11-20",
      comment: "Livrer par l'arrière",
    })
  ).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: "2026-11-20",
    comment: "Livrer par l'arrière",
    lines: [
      { itemId: lait, amount: "4", unitPriceHt: "1.05" },
      { itemId: oeufs, amount: "90", unitPriceHt: "0.25" },
      { itemId: beurre, amount: "2", unitPriceHt: "8.50" },
    ],
  });
  await sendOrder(A.ctx, po);
  draft = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Commander à nouveau", () => {
  it("crée un brouillon avec les mêmes produits et quantités, aux derniers prix connus ; produits archivés ignorés", async () => {
    await setProductArchived(A.ctx, beurre, true);
    const r = await reorderOrder(A.ctx, po, "2099-01-10");
    expect([r.lines, r.skipped]).toEqual([2, 1]);
    const o = (await getOrder(A.ctx, r.id))!;
    expect([
      o.order.status,
      o.order.expectedDate,
      o.order.supplierId,
      o.order.establishmentId,
      o.order.comment,
    ]).toEqual(["draft", "2099-01-10", sup, est, "Livrer par l'arrière Non repris (archivé) : Beurre."]);
    expect(supplierComment(o.order.comment)).toBe("Livrer par l'arrière");
    expect(o.lines.map((l) => [l.name, l.line.packs, l.line.quantity, l.line.unitPriceHt])).toEqual([
      ["Lait entier", "4.0000", "24.0000", "1.100000"], // prix catalogue actuel
      ["Œufs", null, "90.0000", "0.250000"], // pas de prix connu : prix de la commande d'origine
    ]);
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityId, r.id)));
    expect(audit.map((a) => a.action)).toContain("purchase_order.reorder");
  });

  it("reliquat commandé à nouveau : sa note ne repart pas, le prix devenu connu n'est plus « inconnu » (C03-314)", async () => {
    const O = schema.purchaseOrders;
    await db
      .update(O)
      .set({
        costCenter: "bar",
        comment: `Reliquat de BC-2026-0094 (reste non livré le 20/11/2026). Sonner deux fois.${unpricedNote(["Lait entier"])}`,
      })
      .where(eq(O.id, po));
    const o = (await getOrder(A.ctx, (await reorderOrder(A.ctx, po, "2099-01-11")).id))!;
    expect(o.order.comment).toBe("Sonner deux fois. Non repris (archivé) : Beurre.");
    expect(o.order.costCenter).toBe("bar");
  });

  it("refus : brouillon, date passée, lecture seule, autre organisation", async () => {
    await expect(reorderOrder(A.ctx, draft, "2099-01-10")).rejects.toThrow(/Action impossible/);
    await expect(reorderOrder(A.ctx, po, "2020-01-01")).rejects.toThrow(/déjà passée/);
    await expect(reorderOrder({ ...A.ctx, role: "viewer" } as AccessContext, po, "2099-01-10")).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(reorderOrder(B.ctx, po, "2099-01-10")).rejects.toThrow(/introuvable/);
  });
});
