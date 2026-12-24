import { describe, expect, it } from "vitest";
import { ExactSum } from "@/lib/finance/exact-sum";
import { Money, toDecimal } from "@/lib/finance";

describe("ExactSum", () => {
  it("donne exactement le même total que Money.sum", () => {
    const values = ["12.5000", "-3.2500", "0.0001", "1999999999.9999", "7", "+4.1", "0.12345", " 2.50 ", "-0.0001"];
    const exact = values.reduce((a, v) => a.add(v), new ExactSum()).toMoney();
    const ref = Money.sum(values.map((v) => Money.of(v)));
    expect(exact.equals(ref)).toBe(true);
    expect(exact.toStorage()).toBe(ref.toStorage());
  });
  it("valeur absolue et Decimal", () => {
    const s = new ExactSum().addAbs("-2.5").addAbs("1.25").add(toDecimal("0.333333"));
    expect(s.toDecimal().toString()).toBe("4.083333");
  });
  it("refuse une chaîne invalide comme le moteur financier", () => {
    expect(() => new ExactSum().add("12,5")).toThrow(/format décimal invalide/);
  });
  it("somme vide = 0", () => {
    expect(new ExactSum().toMoney().toFixed()).toBe("0.00");
  });
  it("la même chaîne relue des milliers de fois donne toujours le même total", () => {
    const one = new ExactSum(),
      values = ["12.5000", "-3.2500", "0.0001"];
    for (let i = 0; i < 3000; i++) one.add(values[i % 3]!);
    expect(one.toDecimal().toFixed(4)).toBe("9250.1000"); // 1 000 × (12,5000 − 3,2500 + 0,0001)
    expect(() => new ExactSum().add("12.5000").add("12,5000")).toThrow(/format décimal invalide/);
  });
});
