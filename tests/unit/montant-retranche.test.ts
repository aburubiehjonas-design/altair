import { describe, expect, it } from "vitest";
import { Money, formatDeducted } from "@/lib/finance";

describe("montant retranché", () => {
  it("un montant nul, même après arrondi, n'a pas de signe", () => {
    for (const v of ["0", "0.004", "-0.004"]) expect(formatDeducted(Money.of(v))).toMatch(/^0,00\s€$/);
  });
  it("une charge est en moins, un avoir en plus", () => {
    expect(formatDeducted(Money.of("12.5"))).toMatch(/^−12,50\s€$/);
    expect(formatDeducted(Money.of("-3"))).toMatch(/^\+3,00\s€$/);
  });
});
