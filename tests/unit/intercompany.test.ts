import { describe, expect, it } from "vitest";
import { eliminations, internalBalances, matchCompany, normalizeName } from "@/lib/group/intercompany";

const cos = [
  { id: "h", legalName: "AJM Holding SAS", siren: "123456789", vatNumber: "FR12123456789" },
  { id: "s", legalName: "SARL Le Soleil d'Or", siren: null, vatNumber: null },
  { id: "e", legalName: "La Lune", siren: null, vatNumber: null },
];

describe("repérage d'une société du groupe", () => {
  it("normalise accents, formes juridiques et ponctuation", () => {
    expect(normalizeName("SARL Le Soleil d'Or")).toBe("soleil or");
    expect(normalizeName("ÉTOILE S.A.S.")).toBe("etoile");
  });
  it("SIREN, TVA, nom exact ou contenu dans un libellé ; jamais la société elle-même", () => {
    expect(matchCompany({ name: "Fournisseur X", siret: "123 456 789 00012" }, cos)?.id).toBe("h");
    expect(matchCompany({ name: "Fournisseur X", vatNumber: "fr12123456789" }, cos)?.id).toBe("h");
    expect(matchCompany({ name: "VIR SEPA AJM HOLDING LOYER NOV" }, cos)?.id).toBe("h");
    expect(matchCompany({ name: "Soleil d'Or (SARL)" }, cos)?.id).toBe("s");
    expect(matchCompany({ name: "VIR AJM HOLDING" }, cos, "h")).toBeNull();
    // Nom trop court pour être cherché dans un libellé : seulement s'il est identique.
    expect(matchCompany({ name: "CB LUNE DE MIEL" }, cos)).toBeNull();
    expect(matchCompany({ name: "Lune" }, cos)?.id).toBe("e");
  });
});

describe("éliminations et encours", () => {
  const flows = [
    { kind: "loyer", payerCompanyId: "s", payeeCompanyId: "h", amountHt: "2000.10", flowDate: "2026-11-01" },
    { kind: "management_fees", payerCompanyId: "s", payeeCompanyId: "h", amountHt: "999.90", flowDate: "2026-11-02" },
    { kind: "dividendes", payerCompanyId: "s", payeeCompanyId: "h", amountHt: "500", flowDate: "2026-11-03" },
    { kind: "pret", payerCompanyId: "h", payeeCompanyId: "s", amountHt: "10000", flowDate: "2026-01-01" },
    { kind: "remboursement_pret", payerCompanyId: "s", payeeCompanyId: "h", amountHt: "2500", flowDate: "2026-06-01" },
    { kind: "remboursement_pret", payerCompanyId: "s", payeeCompanyId: "h", amountHt: "2500", flowDate: "2027-01-01" },
  ];
  it("charges et produits internes s'annulent, les dividendes réduisent la somme des résultats", () => {
    const e = eliminations(flows.slice(0, 3));
    expect(e).toMatchObject({
      internalRevenueAndCharges: "3000.00",
      internalDividends: "500.00",
      resultImpact: "-500.00",
      count: 3,
    });
  });
  it("encours d'un prêt à une date (remboursements postérieurs ignorés)", () => {
    expect(internalBalances(flows, "2026-11-30")).toEqual([
      { nature: "pret", creditorId: "h", debtorId: "s", amount: "7500.00", negative: false },
    ]);
    expect(internalBalances(flows, "2025-12-31")).toEqual([]);
  });
});
