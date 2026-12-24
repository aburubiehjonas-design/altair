import { describe, expect, it } from "vitest";
import { holidayDeliveryWarning } from "@/lib/purchasing/holiday-delivery";

describe("livraison prévue un jour férié", () => {
  it("nomme le jour férié", () => {
    expect(holidayDeliveryWarning("2026-12-25")).toBe(
      "Jour férié (Noël) : vérifiez que ce fournisseur livre ce jour-là.",
    );
    expect(holidayDeliveryWarning("2027-01-01")).toContain("Jour de l'an");
    // Fête mobile : lundi de Pâques 2027.
    expect(holidayDeliveryWarning("2027-03-29")).toContain("Lundi de Pâques");
  });
  it("ne dit rien un jour ordinaire, sans date ou pendant la frappe", () => {
    for (const d of ["2026-12-24", "", null, undefined, "2026-12"]) expect(holidayDeliveryWarning(d)).toBeNull();
  });
});
