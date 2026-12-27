/** Finance, tours 107 et 108 : libellés courants des banques et solde écrit dans un fichier OFX (C19-324, C19-325). */
import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, categorize } from "@/lib/bank/rules";
import { parseStatement } from "@/lib/bank/statement";

describe("règles courantes", () => {
  it.each([
    ["REM CB N 123456 12/12", "10", "ventes_cb"],
    ["REMISE  DE  CARTES", "10", "ventes_cb"],
    ["TELECOLLECTE CB 121226", "10", "ventes_cb"],
    ["VERSEMENT D'ESPÈCES", "10", "ventes_especes"],
    ["VIR SEPA UBER EATS", "10", "ventes_autres"],
    ["PRLV KLESIA RETRAITE", "-10", "charges_sociales"],
    ["PRLV DIRECTION GENERALE DES FINANCES PUBLIQUES", "-10", "impots_tva"],
    ["COTIS. CARTE BUSINESS", "-10", "frais_bancaires"],
    ["ECH PRET 0001", "-10", "emprunt"],
    ["REMBOURSEMENT DE PRÊT", "-10", "emprunt"],
    // Ce qui ne doit pas changer.
    ["RETRAIT ESPECES GAB", "-10", null],
    ["VIR DGFIP REMBOURSEMENT TVA", "10", null],
    ["PRLV METRO PRODUITS FRAIS", "-10", null],
    ["VIR PAIEMENT FACTURE", "-10", null],
  ])("%s %s : %s", (label, amount, expected) => expect(categorize(label, amount, DEFAULT_RULES)).toBe(expected));

  it("espaces doublés ou ponctuation : une règle ajoutée à la main les ignore aussi", () => {
    const rules = [{ keyword: "E.Leclerc", direction: "out", category: "fournisseurs" }];
    expect(categorize("CB E LECLERC  PARIS", "-10", rules)).toBe("fournisseurs");
    expect(categorize("CB E.LECLERC", "-10", rules)).toBe("fournisseurs");
    expect(categorize("n'importe quoi", "-10", [{ keyword: "***", direction: "out", category: "x" }])).toBeNull();
  });

  it("20 000 opérations se classent vite", () => {
    const start = performance.now();
    for (let i = 0; i < 20_000; i++) categorize(`CB COMMERCE ${i} PARIS`, "-10", DEFAULT_RULES);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("solde OFX", () => {
  const ofx = (end: string, bal: string) =>
    parseStatement(
      "a.ofx",
      `<OFX><BANKTRANLIST><DTSTART>20261201<DTEND>${end}<STMTTRN><DTPOSTED>20261203<TRNAMT>-50.00<FITID>1<NAME>X</STMTTRN></BANKTRANLIST>${bal}</OFX>`,
    ).closing;
  const bal = (d: string, a = "950.00") => `<LEDGERBAL><BALAMT>${a}<DTASOF>${d}120000</LEDGERBAL>`;
  it("lu quand il est de la période du fichier, laissé quand il est plus récent, plus ancien ou illisible", () => {
    expect(ofx("20261210", bal("20261210"))).toEqual({ date: "2026-12-10", balance: "950.0000" });
    expect(ofx("20261130", bal("20261203"))).toEqual({ date: "2026-12-03", balance: "950.0000" });
    expect(ofx("20261210", bal("20261227"))).toBeNull();
    expect(ofx("20261210", bal("20261202"))).toBeNull();
    expect(ofx("20261210", bal("20261210", "?"))).toBeNull();
    expect(ofx("20261210", "")).toBeNull();
  });
});
