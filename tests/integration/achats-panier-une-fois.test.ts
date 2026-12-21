import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { submitCart } from "@/lib/services/purchasing/order-catalog";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit Achats du 21/12/2026 (ACH100-05) : un panier renvoyé avec le même identifiant d'envoi (réseau coupé après l'envoi,
 * double appui, page rechargée) ne crée pas une seconde commande et ne repart pas chez le fournisseur. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, item: string;

const ordersOf = () =>
  db
    .select({ id: schema.purchaseOrders.id, status: schema.purchaseOrders.status })
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.organizationId, A.org.id), eq(schema.purchaseOrders.supplierId, sup)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Panier");
  const co = await createCompany(A.ctx, { legalName: "Panier SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Panier" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur Unique", deliveryDays: [1, 2, 3, 4, 5, 6, 7] })).id;
  item = (await createProduct(A.ctx, { name: "Carotte", unit: "kg", category: "food" })).id;
  await saveOffer(A.ctx, {
    itemId: item,
    supplierId: sup,
    priceHt: "2",
    contentQuantity: "1",
    contentUnit: "kg",
    priceMode: "unite",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Panier envoyé une seule fois (ACH100-05)", () => {
  const cart = (submissionId?: string) => ({
    establishmentId: est,
    lines: [{ itemId: item, supplierId: sup, amount: "3" }],
    send: true,
    email: false,
    costCenter: "cuisine" as const,
    ...(submissionId ? { submissionId } : {}),
  });

  it("le même identifiant renvoyé : aucune nouvelle commande, le résultat du premier envoi est rendu", async () => {
    const id = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";
    const first = await submitCart(A.ctx, cart(id), "Panier");
    expect(first).toHaveLength(1);
    expect(first[0]!.number).toMatch(/^BC-\d{4}-\d{4}$/);
    expect(first[0]!.alreadySubmitted).toBeUndefined();
    const again = await submitCart(A.ctx, cart(id), "Panier");
    expect(again).toHaveLength(1);
    expect(again[0]!.alreadySubmitted).toBe(true);
    expect(again[0]!.orderId).toBe(first[0]!.orderId);
    expect(again[0]!.number).toBe(first[0]!.number);
    expect(await ordersOf()).toHaveLength(1);
  });

  it("deux envois simultanés du même panier : une seule commande", async () => {
    const id = "0a9b8c7d-6e5f-4a3b-8c1d-2e3f4a5b6c7d";
    const before = (await ordersOf()).length;
    const [a, b] = await Promise.all([
      submitCart(A.ctx, cart(id), "Panier"),
      submitCart(A.ctx, cart(id), "Panier"),
    ]);
    expect((await ordersOf()).length).toBe(before + 1);
    expect(a[0]!.orderId).toBe(b[0]!.orderId);
  });

  it("un autre identifiant (ou aucun) : une nouvelle commande, comme avant", async () => {
    const before = (await ordersOf()).length;
    await submitCart(A.ctx, cart("1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e"), "Panier");
    await submitCart(A.ctx, cart(), "Panier");
    expect((await ordersOf()).length).toBe(before + 2);
  });
});
