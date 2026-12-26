import { describe, expect, it } from "vitest";
import { Money, allocate } from "@/lib/finance";

describe("Répartition analytique (plus fort reste)", () => {
  it("ne crée ni ne perd aucun centime", () => {
    const parts = allocate(Money.of("100.00"), ["1", "1", "1"]);
    expect(parts.map((p) => p.toFixed())).toEqual(["33.34", "33.33", "33.33"]);
    expect(Money.sum(parts).toFixed()).toBe("100.00");
  });
  it("respecte des poids hétérogènes", () => {
    const parts = allocate(Money.of("1000"), ["0.5", "0.3", "0.2"]);
    expect(parts.map((p) => p.toFixed())).toEqual(["500.00", "300.00", "200.00"]);
  });
  it("est déterministe et équilibrée sur de nombreux cas", () => {
    for (let cents = 1; cents < 2000; cents += 37) {
      const total = Money.fromMinor(BigInt(cents));
      const parts = allocate(total, ["3", "7", "11", "0"]);
      expect(Money.sum(parts).equals(total)).toBe(true);
      expect(parts[3]!.isZero()).toBe(true);
    }
  });
  it("gère les montants négatifs", () => {
    expect(Money.sum(allocate(Money.of("-0.05"), ["1", "1"])).toFixed()).toBe("-0.05");
  });
  it("une seule clé : même montant qu'avec une seconde clé nulle, au centime (C13-212)", () => {
    for (const v of ["0", "0.005", "-0.005", "12.345", "-1234.5678", "99999999.995"])
      expect(allocate(Money.of(v), ["0.37"])[0]!.toFixed()).toBe(allocate(Money.of(v), ["0.37", "0"])[0]!.toFixed());
    expect(() => allocate(Money.of("1"), ["0"])).toThrow();
    expect(() => allocate(Money.of("1"), ["-1"])).toThrow();
  });
  it("refuse des poids invalides", () => {
    expect(() => allocate(Money.of("1"), [])).toThrow();
    expect(() => allocate(Money.of("1"), ["0", "0"])).toThrow();
    expect(() => allocate(Money.of("1"), ["-1", "2"])).toThrow();
  });
});
