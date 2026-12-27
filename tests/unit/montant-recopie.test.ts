import { describe, expect, it } from "vitest";
import { holdingSchema } from "@/lib/services/account/structure";
import { checkCustomerInvoice } from "@/lib/services/finance/pennylane-write-ventes";
import { payslipBalanceSchema } from "@/lib/services/team/leave";

/** C11-131 : un montant recopié d'une facture (« 1 234,50 € ») était refusé, avec « Ligne incomplète » pour seule réponse. */
const facture = (quantity: string, unitPriceHt: string) => ({
  date: "2026-12-10",
  deadline: "2027-01-09",
  lines: [{ label: "Privatisation", quantity, unitPriceHt, vatRate: "0.1" }],
});

describe("montants recopiés", () => {
  it("lit les espaces, l'euro et les milliers d'une facture client", () => {
    for (const prix of ["1 234,50 €", "1\u202f234,50", "1.234,50", "1234.5"])
      expect(Number(checkCustomerInvoice(facture("2,5", prix))[0]!.unitPriceHt)).toBe(1234.5);
  });

  it("dit ce qui ne va pas au lieu de « Ligne incomplète »", () => {
    expect(() => checkCustomerInvoice(facture("1", "12 34"))).toThrow(/Prix illisible/);
    expect(() => checkCustomerInvoice(facture("deux", "10"))).toThrow(/Quantité illisible/);
    expect(() => checkCustomerInvoice(facture("1", ""))).toThrow(/Ligne incomplète/);
  });

  it("accepte « 51 % » pour une part et un vrai signe moins pour un solde de congés", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const part = holdingSchema.parse({
      parentCompanyId: id,
      childCompanyId: id.replace(/^1/, "2"),
      ownershipPct: "51 %",
    });
    expect(part.ownershipPct).toBe("51");
    const solde = payslipBalanceSchema.parse({
      employeeId: id,
      month: "2026-11",
      balancePrev: "0",
      balanceCur: "−2,5",
    });
    expect(solde.balanceCur).toBe("-2.5");
  });
});
