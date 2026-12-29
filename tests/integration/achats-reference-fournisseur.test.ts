import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { archiveOffer, saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { applyPriceList } from "@/lib/services/purchasing/price-import";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { deleteSuppliers, previewSupplierDeletion } from "@/lib/services/purchasing/supplier-deletion";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { creditRequestEmailText, getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

/** La référence écrite à un fournisseur est la sienne, jamais celle d'un autre (CMD-338 à CMD-341). */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, metro: string, primeur: string;
const offer = async (itemId: string, supplierId: string, supplierRef: string) =>
  saveOffer(A.ctx, { itemId, supplierId, supplierRef, priceHt: "2", contentQuantity: "1", contentUnit: "kg" });
const product = async (name: string, defaultSupplierId: string, supplierRef: string) =>
  (await createProduct(A.ctx, { name, unit: "kg", category: "food", defaultSupplierId, supplierRef })).id;
const sheetRef = async (id: string) =>
  (await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, id)))[0]!.supplierRef;
const orderRef = async (supplierId: string, itemId: string) => {
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate: "2099-01-05" });
  await saveOrderDraft(A.ctx, id, {
    expectedDate: "2099-01-05",
    lines: [{ itemId, amount: "3", unitPriceHt: "2.00" }],
  });
  return (await getOrder(A.ctx, id))!.lines[0]!.supplierRef;
};
const credit = async (supplierId: string, itemId: string, label: string) =>
  (
    await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId,
      requestDate: "2026-11-22",
      lines: [{ itemId, label, reason: "manquant", quantity: "3", unit: "kg", unitPriceHt: "2" }],
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Références");
  const co = await createCompany(A.ctx, { legalName: "Références SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Références Paris" })).id;
  metro = (await createSupplier(A.ctx, { name: "Metro", email: "metro@exemple.fr" })).id;
  primeur = (await createSupplier(A.ctx, { name: "Primeur", email: "primeur@exemple.fr" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Référence du fournisseur sur les bons et les avoirs", () => {
  it("CMD-338 : la demande d'avoir porte la référence de son fournisseur, sinon aucune", async () => {
    const tomate = await product("Tomate", metro, "M-10");
    await offer(tomate, metro, "M-10");
    const text = async (id: string) => creditRequestEmailText((await getCreditRequest(A.ctx, id))!, "Test").body;
    expect(await text(await credit(metro, tomate, "Tomate"))).toContain("Tomate (réf. M-10)");
    const without = await text(await credit(primeur, tomate, "Tomate"));
    expect(without).toContain("- Tomate :");
    expect(without).not.toContain("M-10");
    await offer(tomate, primeur, "P-77");
    expect(await text(await credit(primeur, tomate, "Tomate"))).toContain("Tomate (réf. P-77)");
  });

  it("CMD-339 : produit retiré de la mercuriale, sa référence ne part pas chez un autre fournisseur", async () => {
    const poire = await product("Poire", metro, "M-20");
    const { id } = await offer(poire, metro, "M-20");
    await archiveOffer(A.ctx, id);
    expect(await orderRef(primeur, poire)).toBeNull();
  });

  it("CMD-342 : fiche vidée avant la correction, l'ancienne référence ne part pas ; l'import met la sienne", async () => {
    const cassis = await product("Cassis", metro, "M-21");
    const { id } = await offer(cassis, metro, "M-21");
    await archiveOffer(A.ctx, id);
    // État laissé par les versions d'avant : plus de fournisseur, mais sa référence toujours là.
    await db.update(schema.purchaseItems).set({ supplierRef: "M-21" }).where(eq(schema.purchaseItems.id, cassis));
    expect(await orderRef(primeur, cassis)).toBeNull();
    expect(await orderRef(metro, cassis)).toBe("M-21");
    await applyPriceList(A.ctx, primeur, {
      fileName: "tarif.csv",
      basis: "unit",
      effectiveDate: "2026-12-01",
      lines: [{ itemId: cassis, priceHt: "3", ref: "P-21" }],
    });
    expect([await sheetRef(cassis), await orderRef(primeur, cassis)]).toEqual(["P-21", "P-21"]);
  });

  it("CMD-340 : nouveau fournisseur habituel, la référence de l'ancien ne suit pas ; une référence retapée reste", async () => {
    const change = async (id: string, name: string, supplierRef: string) =>
      updateProduct(A.ctx, id, { name, unit: "kg", category: "food", defaultSupplierId: primeur, supplierRef });
    const prune = await product("Prune", metro, "M-30");
    await offer(prune, metro, "M-30");
    await change(prune, "Prune", "M-30");
    expect(await sheetRef(prune)).toBeNull();
    const figue = await product("Figue", metro, "M-31");
    await offer(figue, metro, "M-31");
    await change(figue, "Figue", "P-31");
    expect(await sheetRef(figue)).toBe("P-31");
    // Fournisseur corrigé sur la fiche : la référence n'est pas connue chez l'ancien, elle est gardée.
    const melon = await product("Melon", metro, "P-32");
    await change(melon, "Melon", "P-32");
    expect(await sheetRef(melon)).toBe("P-32");
  });

  it("CMD-339 et CMD-341 : fournisseur supprimé, avoirs à récupérer annoncés et référence effacée", async () => {
    const kiwi = await product("Kiwi", metro, "M-40");
    // Seul l'avoir « Tomate » de 6 € reste demandé à Metro.
    expect((await previewSupplierDeletion(A.ctx, [metro])).totals).toMatchObject({ credits: 1, creditsHt: "6.0000" });
    await deleteSuppliers(A.ctx, [metro], { confirm: true });
    expect(await sheetRef(kiwi)).toBeNull();
    expect(await orderRef(primeur, kiwi)).toBeNull();
  });
});
