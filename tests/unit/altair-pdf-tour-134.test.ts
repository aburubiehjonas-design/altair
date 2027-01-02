import { describe, expect, it } from "vitest";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";

const ROWS = "Huile  3  20,00  60,00\nRiz  2  20,00  40,00\n";
const verdict = (text: string) => checkFinancialText(text).verdict;

describe("Tour 134 : un total faux n'est jamais dit juste, quel que soit son nom", () => {
  it.each([
    ["Total", "", "100,00"],
    ["Total TTC", "", "100,00"],
    ["Total à régler", "Base HT  100,00\nMontant TVA  20,00\n", "120,00"],
    ["Total à payer", "TVA 20 %  20,00\n", "120,00"],
    ["Montant à régler", "Total HT  100,00\nTVA 20 %  20,00\n", "120,00"],
    ["Total due", "Subtotal  100.00\nVAT 20%  20.00\n", "120.00"],
    ["Amount due", "Net amount  100.00\nVAT 20%  20.00\n", "120.00"],
    ["Totale documento", "Imponibile  100,00\nIVA 22 %  22,00\n", "122,00"],
    ["Totale IVA inclusa", "Imponibile  100,00\nIVA 22 %  22,00\n", "122,00"],
    ["Total factura", "Base imponible  100,00\nIVA 21 %  21,00\n", "121,00"],
    ["Gesamtbetrag", "Nettobetrag  100,00\nMwSt 19 %  19,00\n", "119,00"],
    ["Gesamt inkl. MwSt", "Zwischensumme  100,00\nMwSt 19 %  19,00\n", "119,00"],
  ])("« %s »", (name, before, right) => {
    expect(verdict(`Facture\n${ROWS}${before}${name}  ${right}`)).toBe("ok");
    expect(verdict(`Facture\n${ROWS}${before}${name}  ${right.replace(/^(.)./, "$19")}`)).not.toBe("ok");
  });
  it.each([
    "Total remise",
    "Total points fidélité",
    "Total des économies",
    "Total poids (kg)",
    "Total consignes",
    "Total divers",
  ])("« %s » après le vrai total ne le remplace pas", (name) => {
    const end = `\n${name}  5,00`;
    expect(verdict(`Facture\n${ROWS}Total HT  100,00\nTVA 20 %  20,00\nTotal  120,00${end}`)).toBe("ok");
    expect(verdict(`Facture\n${ROWS}Total HT  100,00\nTVA 20 %  20,00\nTotal  190,00${end}`)).not.toBe("ok");
    expect(verdict(`Facture\n${ROWS}Total  100,00${end}`)).toBe("ok");
  });
  it("un total à régler faux n'est pas caché par un total juste", () => {
    const top = `Facture\n${ROWS}Total HT  100,00\nTVA 20 %  20,00\n`;
    for (const name of ["Total à régler", "Somme due", "À régler", "Amount due"]) {
      expect(verdict(`${top}${name}  190,00\nTotal  120,00`)).not.toBe("ok");
      expect(verdict(`${top}Total  120,00\n${name}  120,00`)).toBe("ok");
    }
  });
  it("sans total lu, seul le calcul des lignes est annoncé", () => {
    const { verdict: v, findings } = checkFinancialText(`Bon de livraison\n${ROWS}`);
    expect(v).toBe("a_verifier");
    expect(findings.at(-1)!.message).toBe("Aucun total lu : seul le calcul des lignes a pu être vérifié");
  });
  it("frais et forfaits expliquent un total seul", () => {
    expect(verdict(`Facture\n${ROWS}Frais de port  15,00\nTotal  115,00`)).toBe("ok");
    expect(verdict(`Facture\n${ROWS}Colis frais  25,00\nTotal HT  125,00`)).toBe("ok");
    expect(verdict(`Facture\n${ROWS}Frais de port  15,00\nTotal  105,00`)).toBe("a_verifier");
  });
  it("« Total » répété après le total HT, ou une ligne qui commence par ce mot, ne gêne pas", () => {
    expect(verdict(`Facture\n${ROWS}Total HT  100,00\nTotal  100,00\nTVA 20 %  20,00\nTotal TTC  120,00`)).toBe("ok");
    expect(verdict(`Facture\nTotale huile  3  20,00  60,00\nRiz  2  20,00  40,00\nTotal  100,00`)).toBe("ok");
  });
});
