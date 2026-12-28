/**
 * Audit Achats du 20/12/2026, lot 2 « Prix justes » : envoi bloqué sans numéro client quand l'établissement le choisit,
 * nature et motif du prix gardés dans l'historique, doublons possibles de facture signalés sans rien bloquer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, getInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, deleteProduct, getProduct } from "@/lib/services/purchasing/products";
import { listOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { getPurchaseControl, savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { offerPriceHistory } from "@/lib/services/purchasing/supplier-offers-prix";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, tomate: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prix");
  const co = await createCompany(A.ctx, { legalName: "Prix SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Prix Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeurs Martin", email: "commandes@exemple.fr" })).id;
  tomate = (
    await createProduct(A.ctx, {
      name: "Tomate",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "2",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const draft = async () => {
  const id = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-12-22" })).id;
  await saveOrderDraft(A.ctx, id, {
    expectedDate: "2026-12-22",
    lines: [{ itemId: tomate, amount: "5", unitPriceHt: "2" }],
  });
  return id;
};

describe("commande sans numéro client", () => {
  it("par défaut, l'envoi passe (avertissement seulement)", async () => {
    const id = await draft();
    expect((await getOrder(A.ctx, id))!.customerRefRequired).toBe(false);
    await sendOrder(A.ctx, id);
    expect((await getOrder(A.ctx, id))!.order.status).toBe("sent");
  });
  it("si l'établissement le choisit, l'envoi est bloqué tant que le numéro manque, puis passe", async () => {
    await savePurchaseControl(A.ctx, { establishmentId: est, requireCustomerRef: "oui", priceTolerancePct: "2" });
    const c = await getPurchaseControl(A.ctx, est);
    expect(c.effective.requireCustomerRef).toBe(true);
    expect(c.effective.priceTolerancePct).toBe("2");
    const id = await draft();
    // Le bon l'annonce avant l'envoi, au lieu de « Vous pouvez envoyer quand même » (CMD-370).
    expect((await getOrder(A.ctx, id))!.customerRefRequired).toBe(true);
    await expect(sendOrder(A.ctx, id)).rejects.toThrow(/Numéro client manquant/);
    expect((await getOrder(A.ctx, id))!.order.status).toBe("draft");
    await setSupplierCustomerRefs(A.ctx, sup, [{ establishmentId: est, customerRef: "CLI-42" }]);
    await sendOrder(A.ctx, id);
    const o = (await getOrder(A.ctx, id))!;
    expect(o.order.status).toBe("sent");
    expect(o.customerRef).toBe("CLI-42");
  });
  it("tolérance hors bornes refusée", async () => {
    await expect(savePurchaseControl(A.ctx, { establishmentId: est, priceTolerancePct: "25" })).rejects.toThrow(
      /entre 0 et 20/,
    );
  });
});

describe("historique des prix", () => {
  it("nature et motif gardés à chaque changement, auteur noté", async () => {
    const offer = await saveOffer(A.ctx, {
      itemId: tomate,
      supplierId: sup,
      priceHt: "2",
      contentQuantity: "1",
      contentUnit: "kg",
      priceKind: "tarif",
    });
    await saveOffer(A.ctx, {
      id: offer.id,
      itemId: tomate,
      supplierId: sup,
      priceHt: "1.80",
      contentQuantity: "1",
      contentUnit: "kg",
      priceKind: "promotion",
      priceReason: "Promo de Noël",
    });
    const h = (await offerPriceHistory(A.ctx, [offer.id])).get(offer.id)!;
    expect(h).toHaveLength(2);
    const last = h.find((p) => p.priceKind === "promotion")!;
    expect(last.reason).toBe("Promo de Noël");
    expect(last.createdBy).toBe(A.ctx.userId);
    expect(h.find((p) => p.priceKind === "tarif")!.reason).toBeNull();
    await expect(
      saveOffer(A.ctx, {
        itemId: tomate,
        supplierId: sup,
        priceHt: "1",
        contentQuantity: "1",
        contentUnit: "kg",
        priceKind: "solde" as never,
      }),
    ).rejects.toThrow();
  });
});

describe("doublons de facture", () => {
  const line = {
    label: "Tomate",
    category: "food" as const,
    quantity: "10",
    unit: "kg" as const,
    unitPriceHt: "2",
    vatRate: "5,5",
  };
  it("même fournisseur, même TTC, date à 7 jours près, autre numéro : signalé ; au-delà ou autre montant : non", async () => {
    const a = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-100",
      invoiceDate: "2026-12-01",
      lines: [line],
    });
    const b = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-100B",
      invoiceDate: "2026-12-05",
      lines: [line],
    });
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-200",
      invoiceDate: "2026-12-20",
      lines: [line],
    });
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-300",
      invoiceDate: "2026-12-02",
      lines: [{ ...line, quantity: "11" }],
    });
    const ia = (await getInvoice(A.ctx, a.id))!;
    expect(ia.possibleDuplicates.map((d) => d.invoiceNumber)).toEqual(["F-100B"]);
    const ib = (await getInvoice(A.ctx, b.id))!;
    expect(ib.possibleDuplicates.map((d) => d.invoiceNumber)).toEqual(["F-100"]);
  });
});

describe("demandes de Jonas du 20/12", () => {
  it("unité de stock « sachet »", async () => {
    const id = (await createProduct(A.ctx, { name: "Levure", unit: "sachet", category: "food" })).id;
    expect((await getProduct(A.ctx, id))!.item.unit).toBe("sachet");
  });
  it("supprimer un produit : sorti des listes avec ses offres, commandes et historique gardés, lecteur refusé", async () => {
    const id = (
      await createProduct(A.ctx, {
        name: "Basilic",
        unit: "botte",
        category: "food",
        defaultSupplierId: sup,
        catalogPriceHt: "1",
      })
    ).id;
    const offer = await saveOffer(A.ctx, {
      itemId: id,
      supplierId: sup,
      priceHt: "1",
      contentQuantity: "1",
      contentUnit: "botte",
    });
    const po = await draft();
    await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-12-22",
      lines: [{ itemId: id, amount: "2", unitPriceHt: "1" }],
    });
    await expect(deleteProduct({ ...A.ctx, role: "viewer" }, id)).rejects.toBeInstanceOf(PermissionDeniedError);
    const r = await deleteProduct(A.ctx, id);
    expect(r.offersArchived).toBe(1);
    expect((await getProduct(A.ctx, id))!.item.archivedAt).not.toBeNull();
    expect((await listOffers(A.ctx, { itemId: id })).map((o) => o.offer.id)).not.toContain(offer.id);
    expect((await getOrder(A.ctx, po))!.lines.map((l) => l.line.itemId)).toContain(id);
    expect((await offerPriceHistory(A.ctx, [offer.id])).get(offer.id)).toHaveLength(1);
    await expect(deleteProduct(A.ctx, id)).rejects.toThrow(/déjà supprimé/);
  });
});
