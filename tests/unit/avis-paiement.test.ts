import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import {
  buildNoticeMail,
  labelCitesNumber,
  matchBankPayments,
  matchSupplier,
  normalizeName,
} from "@/lib/services/purchasing/supplier-payment-notices";

describe("Avis de paiement : fonctions pures", () => {
  it("nom comparable sans accents ni forme juridique", () => {
    expect(normalizeName("MARÉE Durand S.A.S.")).toBe("maree durand");
    expect(normalizeName(null)).toBe("");
  });

  it("fournisseur retrouvé par son nom, jamais deviné entre deux", () => {
    const list = [{ name: "Marée Durand" }, { name: "Metro" }, { name: "Metro Cash" }];
    expect(matchSupplier("MAREE DURAND SARL", list)?.name).toBe("Marée Durand");
    expect(matchSupplier("Durand", list)).toBeNull();
    expect(matchSupplier("Metro", list)?.name).toBe("Metro");
    expect(matchSupplier("Metro Cash & Carry", list)).toBeNull();
  });

  it("virement : montant exact, nom dans le libellé, après la facture, sans ambiguïté", () => {
    const inv = [{ id: "a", supplier: "Boucherie Martin", date: "2026-12-01", amount: Money.of("450.00") }];
    const ok = { id: "t", date: "2026-12-10", amount: Money.of("450.00"), label: "VIR BOUCHERIE MARTIN" };
    expect(matchBankPayments(inv, [ok]).get("a")?.id).toBe("t");
    expect(matchBankPayments(inv, [{ ...ok, amount: Money.of("450.01") }]).size).toBe(0);
    expect(matchBankPayments(inv, [{ ...ok, date: "2026-11-30" }]).size).toBe(0);
    expect(matchBankPayments(inv, [{ ...ok, label: "VIR MARTIN" }]).size).toBe(0);
    expect(matchBankPayments(inv, [ok, { ...ok, id: "t2" }]).size).toBe(0);
  });

  it("e-mail lisible, données manquantes jamais inventées", () => {
    const m = buildNoticeMail({
      sender: "Le Resto",
      supplier: "Metro",
      lines: [{ number: null, date: null, amountTtc: null, paidOn: "2026-12-15", viaBank: false }],
    });
    expect(m.subject).toBe("Paiement de votre facture : Le Resto");
    expect(m.text).toContain("• Facture, réglée le 15/12/2026");
    expect(m.text).not.toContain("0,00");
  });
});

describe("preuve par le numéro de facture (audit ChatGPT OPS-14)", () => {
  it("le libellé doit citer le numéro, chiffres seuls ou numéro entier", () => {
    expect(labelCitesNumber("VIR SEPA BOUCHERIE MARTIN FACT 77", "BM-77")).toBe(true);
    expect(labelCitesNumber("VIR SEPA MARTIN BM77", "BM-77")).toBe(true);
    expect(labelCitesNumber("VIR SEPA MARTIN FACT 0077", "BM-0077")).toBe(true);
    expect(labelCitesNumber("VIR SEPA BOUCHERIE MARTIN", "BM-77")).toBe(false);
    expect(labelCitesNumber("VIR SEPA MARTIN 1770", "BM-77")).toBe(false);
    expect(labelCitesNumber("VIR SEPA MARTIN 77", null)).toBe(false);
  });
});
