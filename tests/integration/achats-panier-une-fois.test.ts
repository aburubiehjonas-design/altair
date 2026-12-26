import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { submitCart } from "@/lib/services/purchasing/order-catalog";
import { cancelOrder } from "@/lib/services/purchasing/orders";
import { receiveOrder, receptionAlreadySaved, type ReceptionInput } from "@/lib/services/purchasing/orders-reception";
import {
  countsAlreadyValidated,
  createInventory,
  saveInventoryCounts,
  validateInventory,
} from "@/lib/services/purchasing/stock";
import { todayParis } from "@/lib/web/scope";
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
  const cart = (submissionId?: string, amount = "3") => ({
    establishmentId: est,
    lines: [{ itemId: item, supplierId: sup, amount }],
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
      submitCart(A.ctx, cart(id, "4"), "Panier"),
      submitCart(A.ctx, cart(id, "4"), "Panier"),
    ]);
    expect((await ordersOf()).length).toBe(before + 1);
    expect(a[0]!.orderId).toBe(b[0]!.orderId);
  });

  it("un autre identifiant (ou aucun) : une nouvelle commande, comme avant", async () => {
    const before = (await ordersOf()).length;
    await submitCart(A.ctx, cart("1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "5"), "Panier");
    await submitCart(A.ctx, cart(), "Panier");
    expect((await ordersOf()).length).toBe(before + 2);
  });

  it("même panier partagé validé sur deux appareils : une seule commande, sauf si la première a été annulée", async () => {
    const before = (await ordersOf()).length;
    const [a, b] = await Promise.all([
      submitCart(A.ctx, cart("2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f", "7"), "Panier"),
      submitCart(A.ctx, cart("3d4e5f6a-7b8c-4d9e-8f1a-2b3c4d5e6f7a", "7.0"), "Panier"),
    ]);
    expect((await ordersOf()).length).toBe(before + 1);
    expect(a[0]!.orderId).toBe(b[0]!.orderId);
    expect([a, b].filter((r) => r[0]!.alreadySubmitted)).toHaveLength(1);
    expect([a, b].filter((r) => r[0]!.sameCart)).toHaveLength(1);
    await cancelOrder(A.ctx, a[0]!.orderId, "Erreur de saisie");
    await submitCart(A.ctx, cart("4e5f6a7b-8c9d-4e0f-9a2b-3c4d5e6f7a8b", "7"), "Panier");
    expect((await ordersOf()).length).toBe(before + 2);
  });

  it("C03-236 : la cuisine puis le bar commandent la même chose, les deux partent", async () => {
    const before = (await ordersOf()).length;
    await submitCart(A.ctx, cart("5f6a7b8c-9d0e-4f1a-8b3c-4d5e6f7a8b9c", "9"), "Panier");
    const [bar] = await submitCart(
      A.ctx,
      { ...cart("6a7b8c9d-0e1f-4a2b-9c4d-5e6f7a8b9c0d", "9"), costCenter: "bar" as const },
      "Panier",
    );
    expect(bar!.sameCart).toBeUndefined();
    expect((await ordersOf()).length).toBe(before + 2);
  });

  it("réception renvoyée après une réponse perdue : reconnue, une autre quantité ne l'est pas", async () => {
    const [r] = await submitCart(A.ctx, cart("5f6a7b8c-9d0e-4f1a-8b3c-4d5e6f7a8b9c", "8"), "Panier");
    const [line] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, r!.orderId));
    const input = {
      receivedDate: todayParis(),
      lines: [{ lineId: line!.id, receivedQuantity: "6,5", receivedUnitPriceHt: "2" }],
    } as ReceptionInput;
    expect(await receptionAlreadySaved(A.ctx, r!.orderId, input)).toBe(false);
    await receiveOrder(A.ctx, r!.orderId, input);
    await expect(receiveOrder(A.ctx, r!.orderId, input)).rejects.toThrow(
      "déjà été enregistrée, sans doute depuis un autre appareil",
    );
    expect(await receptionAlreadySaved(A.ctx, r!.orderId, input)).toBe(true);
    const other = { ...input, lines: [{ ...input.lines[0]!, receivedQuantity: "8" }] };
    expect(await receptionAlreadySaved(A.ctx, r!.orderId, other)).toBe(false);
  });

  it("un inventaire validé puis renvoyé (réponse perdue) est reconnu, une autre saisie non", async () => {
    const inv = await createInventory(A.ctx, { establishmentId: est, countDate: todayParis() });
    const counts = [{ itemId: item, quantity: "2,5" }];
    await saveInventoryCounts(A.ctx, inv.id, counts, undefined, { merge: true });
    expect(await countsAlreadyValidated(A.ctx, inv.id, counts)).toBeNull();
    await validateInventory(A.ctx, inv.id);
    expect(await countsAlreadyValidated(A.ctx, inv.id, counts)).toBe(1);
    expect(await countsAlreadyValidated(A.ctx, inv.id, [{ itemId: item, quantity: "3" }])).toBeNull();
    expect(await countsAlreadyValidated(A.ctx, inv.id, [{ itemId: item, quantity: "" }])).toBeNull();
  });
});
