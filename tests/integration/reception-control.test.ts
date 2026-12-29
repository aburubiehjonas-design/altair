import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { receptionControl, receptionGaps } from "@/lib/services/purchasing/orders-controle";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let fa1: string, est: string, est2: string, sup: string, lait: string, oeufs: string, po: string;
const inv = (n: string, lines: { label: string; quantity: string; unit: "L" | "pièce" | "kg"; price: string }[]) =>
  createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: n,
    invoiceDate: "2026-11-22",
    purchaseOrderId: po,
    lines: lines.map((l) => ({
      label: l.label,
      category: "food" as const,
      quantity: l.quantity,
      unit: l.unit,
      unitPriceHt: l.price,
      vatRate: "5,5",
      trackPrice: true,
    })),
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reception");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Réception SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Réception Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Réception Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  lait = (await createProduct(A.ctx, { name: "Lait entier", unit: "L", category: "food" })).id;
  oeufs = (await createProduct(A.ctx, { name: "Œufs", unit: "pièce", category: "food" })).id;
  po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: "2026-11-20",
    lines: [
      { itemId: lait, amount: "24", unitPriceHt: "1.10" },
      { itemId: oeufs, amount: "90", unitPriceHt: "0.25" },
    ],
  });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  await receiveOrder(A.ctx, po, {
    receivedDate: "2026-11-21",
    lines: [
      { lineId: o.lines[0]!.line.id, receivedQuantity: "18", receivedUnitPriceHt: "1.10" },
      { lineId: o.lines[1]!.line.id, receivedQuantity: "88", receivedUnitPriceHt: "0.25" },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Contrôle commandé / reçu / facturé (FIN-PURCH-007)", () => {
  it("sans facture liée : facturé « Donnée manquante », écarts de réception à tolérance 0", async () => {
    const c = (await receptionControl(A.ctx, po))!;
    expect([c.hasInvoice, c.tolerancePct, c.toleranceOrigin, c.status]).toEqual([false, null, "defaut", "ecart"]);
    const l = c.lines.find((x) => x.itemId === lait)!;
    expect([
      l.invoiced,
      l.invoicedReason,
      l.control.receivedGap!.toString(),
      l.control.receivedGapPct!.toFixed(1),
      l.control.receivedOutside,
    ]).toEqual([null, "aucune facture liée à la commande", "-6", "-25.0", true]);
    expect(c.lines.find((x) => x.itemId === oeufs)!.control.receivedOutside).toBe(true); // 88 / 90 sans tolérance
  });

  it("tolérance de l'établissement : 5 % absorbe 2 œufs manquants, pas 6 L de lait", async () => {
    await savePurchaseControl(A.ctx, { establishmentId: est, receptionTolerancePct: "5" });
    const c = (await receptionControl(A.ctx, po))!;
    expect([c.tolerancePct, c.toleranceOrigin]).toEqual(["5", "etablissement"]);
    expect(c.lines.find((x) => x.itemId === oeufs)!.control.receivedOutside).toBe(false);
    expect(c.lines.find((x) => x.itemId === lait)!.control.receivedOutside).toBe(true);
    expect((await receptionGaps(A.ctx, [est], "2026-11-01")).map((g) => g.lines.map((l) => l.label))).toEqual([
      ["Lait entier"],
    ]);
  });

  it("facture liée : 20 L facturés pour 18 reçus = erreur de quantité et de prix, manquant non facturé jamais réclamé, écart toléré ignoré", async () => {
    fa1 = (
      await inv("FA-1", [
        { label: "Lait entier", quantity: "20", unit: "L", price: "1.15" },
        { label: "Œufs", quantity: "88", unit: "pièce", price: "0.25" },
      ])
    ).id;
    const c = (await receptionControl(A.ctx, po))!;
    const l = c.lines.find((x) => x.itemId === lait)!;
    expect([
      c.hasInvoice,
      l.invoiced!.toString(),
      l.invoicedUnitPrice!.toString(),
      l.control.invoicedGap!.toString(),
      l.control.invoicedNotDelivered,
      l.control.invoicedOutside,
    ]).toEqual([true, "20", "1.15", "2", false, true]);
    const s = (await suggestionsFromOrder(A.ctx, po))!;
    expect(s.suggestions.map((x) => [x.label, x.reason, x.quantity, x.unitPriceHt, x.note])).toEqual([
      ["Lait entier", "erreur_quantite", "2", "1.15", "Facturé 20 L, reçu 18 L"],
      // Prix de la facture (1,15 €) au-dessus du prix commandé (1,10 €), sur les 18 L livrés (C03-177).
      ["Lait entier", "erreur_prix", "18", "0.05", ""],
    ]);
    // 24 commandés, 20 facturés : les 4 L ni livrés ni facturés n'ont rien coûté, ils ne se réclament pas (C03-176).
    expect(s.notBilled).toEqual(["Lait entier (4 L)"]); // Œufs : 88 / 90 dans la tolérance de 5 % → ligne conforme, aucun manquant proposé.
    expect(c.lines.find((x) => x.itemId === oeufs)!.control.status).toBe("ok");
  });

  it("facture annulée ignorée ; produit facturé sous une autre unité = autre produit, facturé 0", async () => {
    await cancelInvoice(A.ctx, { id: fa1, reason: "erreur de saisie" });
    expect((await receptionControl(A.ctx, po))!.hasInvoice).toBe(false);
    await inv("FA-2", [{ label: "Lait entier", quantity: "3", unit: "kg", price: "1" }]);
    const l = (await receptionControl(A.ctx, po))!.lines.find((x) => x.itemId === lait)!;
    // La ligne « Lait entier » en kg crée un autre produit (désignation + unité) : rien de facturé pour le lait en L.
    expect([l.invoiced!.toString(), l.invoicedReason, l.control.invoicedOutside, l.control.status]).toEqual([
      "0",
      null,
      true,
      "ecart",
    ]);
  });

  it("droits et périmètre", async () => {
    expect(await receptionControl(B.ctx, po)).toBeNull();
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    expect(await receptionGaps(restricted, [est], "2026-11-01")).toEqual([]);
    const noPurchases: AccessContext = { ...A.ctx, role: "staff" };
    await expect(receptionControl(noPurchases, po)).rejects.toThrow(PermissionDeniedError);
  });
});
