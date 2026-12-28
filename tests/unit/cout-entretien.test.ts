/** Audit 360°, chantier 06, tour 97 (C06-254) : montants d'entretien mal tapés. */
import { describe, expect, it } from "vitest";
import { cost } from "@/lib/services/compliance/maintenance-commun";

const lu = (v: string | null) => {
  const r = cost.safeParse(v);
  return r.success ? r.data : r.error.issues[0]!.message;
};

describe("montant d'une visite, d'un devis ou d'une facture de réparation", () => {
  it("lit les écritures françaises habituelles", () => {
    expect([null, "", "180,50", "1 250", "1.250,00", "1250 €", "460.0000", "0"].map(lu)).toEqual([
      null,
      null,
      "180.50",
      "1250.00",
      "1250.00",
      "1250.00",
      "460.00",
      "0.00",
    ]);
  });

  it("refuse un millier écrit avec une virgule ou un point, au lieu de noter 1,25 €", () => {
    for (const v of ["1,250", "1.250", "12,345", "0,1234"]) expect(lu(v)).toMatch(/Deux chiffres au plus/);
  });

  it("refuse un montant impossible, un texte et un montant négatif", () => {
    expect(lu("1000000")).toBe("1000000.00");
    expect(lu("99999999999999")).toMatch(/trop élevé/);
    for (const v of ["abc", "-50", "Infinity", "NaN"]) expect(lu(v)).toMatch(/invalide|trop élevé/);
  });
});
