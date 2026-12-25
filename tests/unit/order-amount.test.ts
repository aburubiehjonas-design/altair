import { describe, expect, it } from "vitest";
import { orderAmountHt } from "@/lib/purchasing/order-amount";

describe("Montant d'un bon, frais de livraison compris (C03-185)", () => {
  const o = { totalHt: "112.00", deliveryFeeHt: "12.00", receivedHt: null };
  it("commande en cours : le total commandé", () => {
    expect(orderAmountHt({ ...o, status: "sent" }).toFixed()).toBe("112.00");
  });
  it("commande reçue : produits livrés et frais", () => {
    expect(orderAmountHt({ ...o, status: "received", receivedHt: "90.00" }).toFixed()).toBe("102.00");
  });
  it("rien de livré : ni produits ni frais", () => {
    expect(orderAmountHt({ ...o, status: "received", receivedHt: "0.00" }).toFixed()).toBe("0.00");
  });
  it("réception ancienne sans montant : le total commandé", () => {
    expect(orderAmountHt({ ...o, status: "received" }).toFixed()).toBe("112.00");
  });
});
