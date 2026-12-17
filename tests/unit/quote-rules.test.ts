import { describe, expect, it } from "vitest";
import { canMove, computeQuote, isExpired, nextQuoteNumber, quoteDoc } from "@/lib/quotes/rules";

describe("devis : calculs", () => {
  it("ventile la TVA par taux sur le TTC, sans flottant, et calcule l'acompte", () => {
    const t = computeQuote(
      [
        { label: "Menu", quantity: "25", unitPriceTtc: "45,00", vatRate: "10" },
        { label: "Vin", quantity: "10", unitPriceTtc: "32.50", vatRate: "20" },
        { label: "Remise", quantity: "1", unitPriceTtc: "-25", vatRate: "10" },
      ],
      "30",
    );
    expect(t.lines.map((l) => l.totalTtc)).toEqual(["1125.00", "325.00", "-25.00"]);
    // 10 % : 1100 TTC → 1000 HT + 100 ; 20 % : 325 TTC → 270,83 HT + 54,17.
    expect(t.byRate).toEqual([
      { rate: "10", ht: "1000.00", vat: "100.00", ttc: "1100.00" },
      { rate: "20", ht: "270.83", vat: "54.17", ttc: "325.00" },
    ]);
    expect({ ht: t.ht, vat: t.vat, ttc: t.ttc, deposit: t.deposit }).toEqual({
      ht: "1270.83",
      vat: "154.17",
      ttc: "1425.00",
      deposit: "427.50",
    });
    expect(computeQuote([{ label: "x", quantity: "3", unitPriceTtc: "0.1", vatRate: "5,5" }], null)).toMatchObject({
      ttc: "0.30",
      deposit: "0.00",
    });
    expect(() => computeQuote([{ label: "x", quantity: "1", unitPriceTtc: "10", vatRate: "7" }], null)).toThrow();
  });

  it("numérote, expire et contrôle les changements de statut", () => {
    expect(nextQuoteNumber(2026, [])).toBe("DEV-2026-0001");
    expect(nextQuoteNumber(2026, ["DEV-2026-0009", "DEV-2025-0040", "DEV-2026-0002"])).toBe("DEV-2026-0010");
    expect(isExpired({ status: "envoye", validUntil: "2026-11-01" }, "2026-11-02")).toBe(true);
    expect(isExpired({ status: "accepte", validUntil: "2026-11-01" }, "2026-11-02")).toBe(false);
    expect(canMove("brouillon", "envoye")).toBe(true);
    expect(canMove("brouillon", "accepte")).toBe(false);
    expect(canMove("accepte", "brouillon")).toBe(false);
  });

  it("produit le document avec totaux, acompte et bloc d'accord", () => {
    const totals = computeQuote([{ label: "Menu", quantity: "2", unitPriceTtc: "50", vatRate: "10" }], "20");
    const base = {
      number: "DEV-2026-0001",
      title: "Anniversaire",
      issuedOn: "2026-11-28",
      validUntil: "2026-12-28",
      eventKind: "privatisation",
      eventDate: "2026-12-12",
      eventTime: "20:00",
      guests: 2,
      seller: { name: "Le Bistrot", legal: ["Bistrot SAS"] },
      client: { name: "Jean Test", company: null, email: null, phone: null, address: null },
      totals,
      depositPercent: "20",
      terms: "Conditions",
      notes: null,
    };
    const txt = JSON.stringify(quoteDoc({ ...base, accepted: null }));
    expect(txt).toContain("Devis DEV-2026-0001");
    expect(txt).toContain("Acompte à la signature : 20 %");
    expect(txt).toContain("Bon pour accord");
    expect(JSON.stringify(quoteDoc({ ...base, accepted: { name: "Jean Test", at: "28/11/2026 21:00" } }))).toContain(
      "accepté en ligne par Jean Test",
    );
  });
});
