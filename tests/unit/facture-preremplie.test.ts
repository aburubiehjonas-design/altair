import { describe, expect, it } from "vitest";
import { editablePrice, invoiceVatRate } from "@/lib/purchasing/invoice-prefill";

describe("facture préremplie depuis une réception (tour 91)", () => {
  it("prend la TVA de la fiche du produit avant celle de sa catégorie", () => {
    expect(invoiceVatRate("0.0550", "beverage")).toBe("0.055");
    expect(invoiceVatRate("0.2000", "food")).toBe("0.20");
  });
  it("sans taux sur la fiche, ou taux hors de la liste : taux habituel de la catégorie", () => {
    expect(invoiceVatRate(null, "food")).toBe("0.055");
    expect(invoiceVatRate(null, "beverage")).toBe("0.20");
    expect(invoiceVatRate("0.0700", "food")).toBe("0.055");
  });
  it("écrit les prix avec leurs centimes, sans perdre de décimale", () => {
    expect(editablePrice("11.2000")).toBe("11,20");
    expect(editablePrice("7.0000")).toBe("7,00");
    expect(editablePrice("0.1234")).toBe("0,1234");
    expect(editablePrice("12")).toBe("12,00");
  });
});
