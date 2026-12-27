/** Finance, tour 104 : le libellé de la banque nomme-t-il ce fournisseur ou cette facture ? (C19-321, C19-322) */
import { describe, expect, it } from "vitest";
import { matchTransaction, type InvoiceCandidate } from "@/lib/bank/cash-rules";
import { namesParty, quotesNumber } from "@/lib/bank/names";
import { matchScore } from "@/lib/bank/rules";

describe("nom du fournisseur dans un libellé", () => {
  it.each([
    ["PRLV METRO CASH AND CARRY", "Metro France SAS", true],
    ["PRLVMETRO 1234", "METRO", true],
    ["VIR LOYER PARIS 12", "Primeurs de Paris", false],
    ["PRLV SERVICE DE L EAU", "Service Froid", false],
    ["VIR BIOCOOP DECEMBRE", "Bio", false],
    ["VIR BIO DECEMBRE", "Bio", true],
    ["VIR EDF1234", "EDF", true],
    ["PRLV PARIS DISTRIBUTION", "Paris Distribution", true],
    ["PRLV PARIS HABITAT", "Paris Distribution", false],
    ["VIR POISSONNERIE LÉA", "Poissonnerie Lea", true],
    [null, "Metro", false],
    ["VIR", null, false],
  ])("%s / %s", (label, party, expected) => expect(namesParty(label, party)).toBe(expected));
});

describe("numéro de facture dans un libellé", () => {
  it.each([
    ["VIR FA-2026-12 METRO", "FA-2026-12", true],
    ["VIR FA-2026-123", "FA-2026-12", false],
    ["CB 12/05 RESTAURANT", "12", false],
    ["VIR FACT 12", "12", true],
    ["VIR FACTURE N° 12", "12", true],
    ["VIR DEFAC 12", "12", false],
    ["VIR 4512", "4512", true],
    ["VIR", null, false],
  ])("%s / %s", (label, number, expected) => expect(quotesNumber(label, number)).toBe(expected));
});

describe("rapprochement", () => {
  const tx = { amount: "-120.00", bookingDate: "2026-12-10", label: "PRLV LOYER PARIS" };
  const inv = {
    totalTtc: "120.00",
    kind: "invoice",
    invoiceDate: "2026-12-09",
    dueDate: null,
    supplier: "Primeurs de Paris",
  };
  it("même montant, autre bénéficiaire de Paris : proposé, jamais marqué payé tout seul (seuil 80)", () => {
    expect(matchScore(tx, inv)).toBeLessThan(80);
    expect(matchScore({ ...tx, label: "PRLV PRIMEURS PARIS" }, inv)).toBeGreaterThanOrEqual(80);
    expect(matchScore({ ...tx, label: "VIR FA-88120" }, { ...inv, invoiceNumber: "FA-88120" })).toBeGreaterThanOrEqual(
      80,
    );
  });
  it("transactions Pennylane : « LOYER PARIS » reste à vérifier, « PRIMEURS » est sûr", () => {
    const facture: InvoiceCandidate = {
      ref: "1",
      source: "altair_purchase",
      label: "x",
      number: "88120",
      amount: "120.00",
      date: "2026-12-09",
      dueDate: null,
      thirdParty: "Primeurs de Paris",
    };
    const lire = (label: string) =>
      matchTransaction({ amount: "-120.00", date: "2026-12-10", label, category: null }, [facture], [], new Set())
        ?.confidence;
    expect([lire("PRLV LOYER PARIS"), lire("PRLV PRIMEURS"), lire("VIR 88120")]).toEqual(["probable", "sure", "sure"]);
  });
});
