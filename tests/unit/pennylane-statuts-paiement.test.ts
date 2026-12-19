/**
 * Vraies données Pennylane (19/12/2026, captures de Jonas) : « payée hors Pennylane » et « paiement trouvé » sont
 * payées, « à traiter » n'est pas à payer, et une opération n'est à justifier que si une facture ne la couvre pas.
 */
import { describe, expect, it } from "vitest";
import { awaitsProcessing, mapRecord, transactionToJustify } from "@/lib/pennylane/client";
import { reclassifiedHistoric } from "@/lib/services/purchasing/supplier-payment-notices";

const inv = (o: Record<string, unknown>) =>
  mapRecord("supplier_invoice", { id: 1, amount: "120.00", remaining_amount_with_tax: "-120.00", ...o });

describe("état de paiement des factures fournisseurs", () => {
  it("« payée hors Pennylane » est payée même si paid vaut false et le reste n'est pas à zéro", () => {
    expect(inv({ payment_status: "paid_offline", paid: false })?.paymentStatus).toBe("paid");
  });
  it("« paiement trouvé » et « payée » sont payées", () => {
    expect(inv({ payment_status: "payment_found" })?.paymentStatus).toBe("paid");
    expect(inv({ payment_status: "fully_paid" })?.paymentStatus).toBe("paid");
  });
  it("« à payer » reste à payer", () => {
    expect(inv({ payment_status: "to_be_paid", paid: false })?.paymentStatus).toBe("unpaid");
  });
  it("« à traiter » reste une dette possible mais attend une décision dans Pennylane", () => {
    const r = inv({ payment_status: "to_be_processed", paid: false });
    expect(r?.paymentStatus).toBe("unpaid");
    expect(awaitsProcessing(r?.raw)).toBe(true);
    expect(awaitsProcessing(inv({ payment_status: "to_be_paid" })?.raw)).toBe(false);
  });
});

describe("opérations à justifier", () => {
  it("justificatif exigé et montant pas couvert : à justifier", () => {
    expect(transactionToJustify({ attachment_required: true, outstanding_balance: "-238.80" })).toBe(true);
  });
  it("montant entièrement couvert par une facture : justifiée", () => {
    expect(transactionToJustify({ attachment_required: true, outstanding_balance: "0.0" })).toBe(false);
  });
  it("justificatif facultatif : jamais à justifier", () => {
    expect(transactionToJustify({ attachment_required: false, outstanding_balance: "12.00" })).toBe(false);
  });
  it("sans outstanding_balance, le justificatif exigé décide", () => {
    expect(transactionToJustify({ attachment_required: true })).toBe(true);
  });
});

describe("avis de paiement après la correction", () => {
  it("une facture passée « payée hors Pennylane » avant la correction est de l'historique, sans e-mail", () => {
    expect(reclassifiedHistoric("paid_offline", "2026-11-02T10:00:00.000+01:00")).toBe(true);
    expect(reclassifiedHistoric("payment_found", null)).toBe(true);
  });
  it("une facture marquée payée après la correction prévient le fournisseur comme avant", () => {
    expect(reclassifiedHistoric("paid_offline", "2026-12-21T09:00:00.000+01:00")).toBe(false);
    expect(reclassifiedHistoric("fully_paid", "2026-11-02T10:00:00Z")).toBe(false);
  });
});
