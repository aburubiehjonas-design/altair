import { describe, expect, it } from "vitest";
import { Money, fromHT, fromTTC, parseVatRate, vatByRate } from "@/lib/finance";

describe("TVA", () => {
  it("HT → TTC au taux restauration 10 %", () => {
    const b = fromHT(Money.of("41.36"), "0.10");
    expect([b.ht.toFixed(), b.vat.toFixed(), b.ttc.toFixed()]).toEqual(["41.36", "4.14", "45.50"]);
  });
  it("TTC → HT : le TTC encaissé fait foi et HT + TVA = TTC", () => {
    for (const [ttc, rate] of [
      ["45.50", "0.10"],
      ["12.00", "0.20"],
      ["3.99", "0.055"],
      ["0.01", "0.10"],
      ["999999.99", "0.20"],
    ] as const) {
      const b = fromTTC(Money.of(ttc), rate);
      expect(b.ht.add(b.vat).toFixed()).toBe(b.ttc.toFixed());
      expect(b.ttc.toFixed()).toBe(Money.of(ttc).toFixed());
    }
    expect(fromTTC(Money.of("12.00"), "0.20").ht.toFixed()).toBe("10.00");
    expect(fromTTC(Money.of("3.99"), "0.055").ht.toFixed()).toBe("3.78");
  });
  it("gère les montants négatifs (avoirs, remboursements)", () => {
    const b = fromTTC(Money.of("-11.00"), "0.10");
    expect([b.ht.toFixed(), b.vat.toFixed()]).toEqual(["-10.00", "-1.00"]);
  });
  it("normalise les saisies de taux", () => {
    expect(parseVatRate("10").toString()).toBe("0.1");
    expect(parseVatRate("5,5 %").toString()).toBe("0.055");
    expect(parseVatRate("0.2").toString()).toBe("0.2");
    expect(parseVatRate("0").toString()).toBe("0");
  });
  it("refuse un taux inconnu", () => {
    expect(() => parseVatRate("19.6")).toThrow(/non reconnu/);
    expect(() => fromHT(Money.of("10"), "0.07")).toThrow(/non reconnu/);
  });
  it("ventile par taux", () => {
    const m = vatByRate([
      fromTTC(Money.of("11"), "0.1"),
      fromTTC(Money.of("22"), "0.1"),
      fromTTC(Money.of("12"), "0.2"),
    ]);
    expect(m.get("0.1")?.ht.toFixed()).toBe("30.00");
    expect(m.get("0.2")?.vat.toFixed()).toBe("2.00");
  });
});
