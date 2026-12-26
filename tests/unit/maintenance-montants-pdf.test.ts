/** Devis et factures de panne : ce que l'écran dit des montants du PDF joint (C05-107). */
import { describe, expect, it } from "vitest";
import { pdfAmounts } from "@/lib/maintenance/rules";

const kept = { amountHt: "240.0000", amountTtc: "288.0000" };
describe("montants du PDF joint", () => {
  it("« lus » seulement si ce sont bien ceux du PDF", () => {
    expect(pdfAmounts(kept, { totalHt: "240.00", totalTtc: "288.00" })).toBe("lus");
    expect(pdfAmounts({ amountHt: "240.0000", amountTtc: null }, { totalHt: "240.00", totalTtc: "288.00" })).toBe(
      "lus",
    );
  });
  it("PDF sans montant, photo ou saisie seule : rien n'est affirmé", () => {
    expect(pdfAmounts(kept, { totalHt: null, totalTtc: null })).toBeNull();
    expect(pdfAmounts(kept, null)).toBeNull();
  });
  it("montant saisi différent : le PDF est cité", () => {
    expect(pdfAmounts(kept, { totalHt: "250.00", totalTtc: "300.00" })).toEqual({ ht: "250.00", ttc: "300.00" });
  });
});
