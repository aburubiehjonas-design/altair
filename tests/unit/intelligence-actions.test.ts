import { describe, expect, it } from "vitest";
import { negotiationEmail, validateActionSchema } from "@/lib/intelligence/actions";

const base = {
  supplierName: "Marée",
  contactName: null,
  itemName: "Saumon",
  unit: "kg",
  currentPrice: "26,00",
  currentDate: "2026-11-20",
  restaurant: "Le Bistrot",
  signature: "Jonas",
};

describe("negotiationEmail", () => {
  it("hausse : prix avant / après et volumes seulement s'ils existent", () => {
    const m = negotiationEmail({
      ...base,
      reason: "hausse",
      previousPrice: "20,00",
      previousDate: "2026-11-01",
      risePct: "30",
      yearlyQuantity: "120 kg",
    });
    expect(m.subject).toBe("Saumon : évolution de votre tarif");
    expect(m.text.startsWith("Bonjour,\n")).toBe(true);
    expect(m.text).toContain("soit une hausse de 30 %.");
    expect(m.text).toContain("environ 120 kg par an");
    const bare = negotiationEmail({ ...base, reason: "hausse" });
    expect(bare.text).toContain("facturé 26,00 € HT / kg le 20/11/2026");
    expect(bare.text).not.toMatch(/par an|hausse de/);
  });
  it("offre : cite la meilleure offre sans nommer le concurrent", () => {
    const m = negotiationEmail({
      ...base,
      reason: "offre",
      contactName: "Paul",
      bestOffer: "22,50",
      baseLabel: "par kg",
    });
    expect(m.text).toContain("Bonjour Paul,");
    expect(m.text).toContain("offre équivalente à 22,50 € HT par kg");
    expect(m.text.trimEnd().endsWith("Jonas\nLe Bistrot")).toBe(true);
  });
  it("validation du texte avant envoi", () => {
    expect(validateActionSchema.safeParse({ to: "pas-un-mail", subject: "Objet", text: "x".repeat(30) }).success).toBe(
      false,
    );
    expect(validateActionSchema.parse({ to: " Paul@Maree.example ", subject: "Objet", text: "x".repeat(30) }).to).toBe(
      "paul@maree.example",
    );
  });
});

import { proposedPriceTtc, priceChangeSchema } from "@/lib/intelligence/actions";
describe("proposedPriceTtc et saisie du prix", () => {
  it("HT × (1 + TVA), arrondi aux 10 centimes supérieurs", () => {
    expect(proposedPriceTtc("13.00", "0.10").toFixed()).toBe("14.30");
    expect(proposedPriceTtc("13.01", "0.10").toFixed()).toBe("14.40");
    expect(proposedPriceTtc("9.50", "0.20").toFixed()).toBe("11.40");
  });
  it("prix TTC saisi à la française, jamais zéro", () => {
    expect(priceChangeSchema.parse({ priceTtc: " 14,50 € " }).priceTtc).toBe("14.50");
    expect(priceChangeSchema.safeParse({ priceTtc: "0,00" }).success).toBe(false);
    expect(priceChangeSchema.safeParse({ priceTtc: "abc" }).success).toBe(false);
  });
});
