import { describe, expect, it } from "vitest";
import { parseAmount, parseBankDate, parseCsvStatement, parseOfxStatement, parseStatement } from "@/lib/bank/statement";
import { addMonths, categorize, matchScore, occurrences, projectBalance } from "@/lib/bank/rules";

describe("relevés bancaires", () => {
  it("montants et dates des banques françaises", () => {
    expect(parseAmount("1 234,56")).toBe("1234.5600");
    expect(parseAmount("-12,30 €")).toBe("-12.3000");
    expect(parseAmount("1,234.50")).toBe("1234.5000");
    expect(parseAmount("(45,00)")).toBe("-45.0000");
    expect(parseAmount("+0,10")).toBe("0.1000");
    expect(() => parseAmount("abc")).toThrow(/montant invalide/);
    expect(parseBankDate("05/12/2026")).toBe("2026-12-05");
    expect(parseBankDate("05/12/26")).toBe("2026-12-05");
    expect(parseBankDate("20261205120000[0:GMT]")).toBe("2026-12-05");
    expect(() => parseBankDate("31/02/2026")).toThrow(/inexistante/);
  });

  it("CSV avec lignes d'en-tête de banque, débit/crédit, libellés joints et ligne de total ignorée", () => {
    const csv = [
      "Compte courant n° XXXX;;;;",
      "Période du 01/12/2026 au 05/12/2026;;;;",
      "",
      "Date;Libellé;Libellé complémentaire;Débit;Crédit",
      "01/12/2026;REMISE CARTE;CB 123;;1 250,40",
      "02/12/2026;PRLV SEPA URSSAF;;-890,00;",
      "03/12/2026;VIR METRO FRANCE;FACT 778;211,00;",
      "03/12/2026;VIR METRO FRANCE;FACT 778;211,00;",
      ";Total;;1 312,00;1 250,40",
    ].join("\n");
    const p = parseCsvStatement(csv);
    expect(p.errors).toEqual([]);
    expect(p.rows.map((r) => [r.bookingDate, r.label, r.amount])).toEqual([
      ["2026-12-01", "REMISE CARTE · CB 123", "1250.4000"],
      ["2026-12-02", "PRLV SEPA URSSAF", "-890.0000"],
      ["2026-12-03", "VIR METRO FRANCE · FACT 778", "-211.0000"],
      ["2026-12-03", "VIR METRO FRANCE · FACT 778", "-211.0000"],
    ]);
    expect(p.rows[2]!.rowHash).not.toBe(p.rows[3]!.rowHash); // deux paiements identiques le même jour
    expect(parseCsvStatement(csv).rows.map((r) => r.rowHash)).toEqual(p.rows.map((r) => r.rowHash)); // réimport : mêmes empreintes
    expect([p.periodFrom, p.periodTo]).toEqual(["2026-12-01", "2026-12-03"]);
  });

  it("CSV avec colonne Montant et Solde ; en-têtes introuvables refusés", () => {
    const p = parseStatement(
      "releve.csv",
      "Date opération,Date valeur,Libellé,Montant,Solde\n2026-12-01,2026-12-02,EDF,-120.50,4879.50\n",
    );
    expect(p.rows[0]).toMatchObject({ valueDate: "2026-12-02", amount: "-120.5000", balanceAfter: "4879.5000" });
    expect(parseCsvStatement("a;b\n1;2").errors[0]!.message).toMatch(/En-têtes non reconnus/);
  });

  it("OFX : opérations et identifiant de la banque", () => {
    const ofx =
      "OFXHEADER:100\n<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-890.00<FITID>A1<NAME>URSSAF<MEMO>PRLV</STMTTRN>" +
      "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261203<TRNAMT>1250,40<FITID>A2<NAME>REMISE CB</STMTTRN></BANKTRANLIST></OFX>";
    const p = parseOfxStatement(ofx);
    expect(p.rows.map((r) => [r.bookingDate, r.amount, r.label])).toEqual([
      ["2026-12-02", "-890.0000", "URSSAF · PRLV"],
      ["2026-12-03", "1250.4000", "REMISE CB"],
    ]);
    expect(parseStatement("x.ofx", ofx).format).toBe("ofx");
  });
});

describe("classement, rapprochement et prévision", () => {
  const rules = [
    { keyword: "remise carte", direction: "in", category: "ventes_cb" },
    { keyword: "carte", direction: "any", category: "frais_bancaires" },
    { keyword: "urssaf", direction: "out", category: "charges_sociales" },
  ];
  it("règles : le mot le plus long d'abord, sens respecté, accents ignorés", () => {
    expect(categorize("REMISE CARTE 01/12", "100", rules)).toBe("ventes_cb");
    expect(categorize("COMMISSION CARTE", "-3", rules)).toBe("frais_bancaires");
    expect(categorize("Remboursement URSSAF", "50", rules)).toBeNull();
    expect(
      categorize("prlv urssàf", "-50", [{ keyword: "URSSAF", direction: "out", category: "charges_sociales" }]),
    ).toBe("charges_sociales");
  });
  it("rapprochement : montant exact obligatoire, nom du fournisseur et date proches", () => {
    const inv = {
      totalTtc: "211.0000",
      kind: "invoice",
      invoiceDate: "2026-11-20",
      dueDate: "2026-12-05",
      supplier: "Metro France SAS",
    };
    expect(matchScore({ amount: "-211.00", bookingDate: "2026-12-03", label: "VIR METRO FRANCE" }, inv)).toBe(100);
    expect(matchScore({ amount: "-211.00", bookingDate: "2026-12-03", label: "VIR" }, inv)).toBe(70);
    expect(matchScore({ amount: "-211.01", bookingDate: "2026-12-03", label: "VIR METRO" }, inv)).toBe(0);
    expect(
      matchScore({ amount: "211.00", bookingDate: "2026-12-03", label: "METRO" }, { ...inv, kind: "credit_note" }),
    ).toBe(100);
    expect(matchScore({ amount: "-211.00", bookingDate: "2026-11-01", label: "METRO" }, inv)).toBe(0); // avant la facture
  });
  it("flux prévus : mensuel au 31 (fin de mois), trimestriel, hebdomadaire, date de fin", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(
      occurrences({ startDate: "2026-01-31", recurrence: "monthly", endDate: null }, "2026-01-01", "2026-04-30"),
    ).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(
      occurrences({ startDate: "2026-01-15", recurrence: "quarterly", endDate: null }, "2026-03-01", "2026-12-31"),
    ).toEqual(["2026-04-15", "2026-07-15", "2026-10-15"]);
    expect(
      occurrences({ startDate: "2026-12-01", recurrence: "weekly", endDate: "2026-12-20" }, "2026-12-05", "2026-12-31"),
    ).toEqual(["2026-12-08", "2026-12-15"]);
    expect(
      occurrences({ startDate: "2026-11-01", recurrence: "once", endDate: null }, "2026-12-01", "2026-12-31"),
    ).toEqual([]);
  });
  it("courbe : flux en retard le premier jour, point le plus bas", () => {
    const p = projectBalance("1000.00", "2026-12-01", 5, [
      { date: "2026-11-20", amount: "-300.00", label: "retard", kind: "facture" },
      { date: "2026-12-03", amount: "-900.00", label: "URSSAF", kind: "prevu" },
      { date: "2026-12-04", amount: "500.00", label: "ventes", kind: "ventes" },
    ]);
    expect(p.series.map((s) => s.balance)).toEqual(["700.00", "700.00", "-200.00", "300.00", "300.00"]);
    expect(p.low).toEqual({ date: "2026-12-03", balance: "-200.00" });
    expect(p.end).toBe("300.00");
  });
});
