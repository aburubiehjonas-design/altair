import { describe, expect, it } from "vitest";
import { expenseSchema } from "@/lib/services/finance/expenses";

const montant = (v: string) => expenseSchema.shape.amountHt.safeParse(v);

describe("montant d'une charge tapé à la française", () => {
  it("accepte la virgule, les espaces et le signe €", () => {
    for (const v of ["1250,50", "1 250,50", "1\u202f250,50\u00a0€", "1250.50"]) expect(montant(v).data).toBe("1250.50");
  });
  it("« 1.200,50 » et « 12€50 » n'ont qu'une lecture possible", () => {
    expect(montant("1.200,50").data).toBe("1200.50");
    expect(montant("12€50").data).toBe("12.50");
  });
  it("refuse le point des milliers au lieu d'enregistrer 1,20 €", () => {
    for (const v of ["1.200", "1,200", "12 50", "-5", ""]) expect(montant(v).success).toBe(false);
  });
});
