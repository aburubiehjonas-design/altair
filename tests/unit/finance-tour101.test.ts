/** Finance, tour 101 : solde du relevé et lignes de solde (C19-314, C19-316, C19-317). */
import { describe, expect, it } from "vitest";
import { statementGap } from "@/lib/bank/closing-balance";
import { monthToYesterday } from "@/lib/web/scope";
import { isBalanceLine, parseCsvStatement } from "@/lib/bank/statement";

const day = (...rows: [string, string | null][]) => rows.map(([amount, balanceAfter]) => ({ amount, balanceAfter }));

describe("contrôle du solde sur le relevé", () => {
  const rows: [string, string | null][] = [
    ["100.0000", "1100.0000"],
    ["-40.0000", "1060.0000"],
    ["-10.0000", "1050.0000"],
  ];
  it("trouve le solde de fin de journée, quel que soit l'ordre des lignes", () => {
    for (const order of [rows, [...rows].reverse(), [rows[1]!, rows[2]!, rows[0]!]]) {
      expect(statementGap(day(...order), "1050.00")).toBeNull();
      expect(statementGap(day(...order), "1060.00")).toBe("-10.00");
    }
  });
  it("solde unique répété sur chaque ligne, journée qui revient à son départ, opération lue sans solde", () => {
    expect(statementGap(day(["100", "500"], ["-40", "500"]), "500.00")).toBeNull();
    expect(statementGap(day(["100", "1100"], ["-100", "1000"]), "1000.00")).toBeNull();
    expect(statementGap(day(["100", "1100"], ["-30", null]), "1070.00")).toBeNull();
    expect(statementGap(day(["100", null]), "100.00")).toBeNull();
  });
});

describe("séparateur", () => {
  it("la virgule des centimes n'est pas prise pour le séparateur", () => {
    const p = parseCsvStatement(
      "Compte 0000\r\n\r\nDate;Libellé;Débit;Crédit;Solde\r\n01/12/2026;REMISE CB;;12,50;1012,50\r\n02/12/2026;EDF;-3,10;;1009,40",
    );
    expect(p.errors).toEqual([]);
    expect(p.rows.map((r) => [r.line, r.amount])).toEqual([
      [4, "12.5000"],
      [5, "-3.1000"],
    ]);
  });
});

describe("lignes de solde", () => {
  it("reconnaît un solde, jamais un vrai paiement", () => {
    for (const l of [
      "ANCIEN SOLDE",
      "Nouveau solde créditeur au 31/12/2026",
      "SOLDE CREDITEUR AU 30.11.2026",
      "Solde au 30/11/2026",
      "Solde initial",
    ])
      expect(isBalanceLine(l), l).toBe(true);
    for (const l of [
      "SOLDE DE TOUT COMPTE DUPONT",
      "VIR SOLDE FACTURE 12",
      "SOLDE FACTURE 2026-118",
      "INTERETS SOLDE DEBITEUR",
      "SOLDE INITIAL TRAVAUX",
      "Solde",
    ])
      expect(isBalanceLine(l), l).toBe(false);
  });
  it("le solde reporté n'est pas un encaissement ; « Montant opération en euro » est lu", () => {
    const p = parseCsvStatement(
      "Date;Libellé;Débit;Crédit\n30/11/2026;ANCIEN SOLDE CREDITEUR;;5000,00\n01/12/2026;REMISE CB;;120,00",
    );
    expect(p.errors).toEqual([]);
    expect(p.rows.map((r) => r.amount)).toEqual(["120.0000"]);
    expect(
      parseCsvStatement("Date operation;Libelle operation;Montant operation en euro\n01/12/2026;EDF;-12,50").rows[0],
    ).toMatchObject({ label: "EDF", amount: "-12.5000" });
  });
});

describe("mois en cours de Charges fixes (C19-319)", () => {
  it("s'arrête à hier ; le 1er, à aujourd'hui ; mois terminé ou à venir : entier", () => {
    const dec = { from: "2026-12-01", to: "2026-12-31" };
    expect(monthToYesterday(dec, "2026-12-27")).toEqual({ from: "2026-12-01", to: "2026-12-26" });
    expect(monthToYesterday(dec, "2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-30" });
    expect(monthToYesterday(dec, "2026-12-01")).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(monthToYesterday(dec, "2027-01-01")).toBeNull();
    expect(monthToYesterday(dec, "2026-11-30")).toBeNull();
  });
});
