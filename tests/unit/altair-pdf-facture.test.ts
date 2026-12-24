import { describe, expect, it } from "vitest";
import { toDecimal } from "@/lib/finance/decimal";
import { checkFinancialText, explainGap } from "@/lib/pdf-engine/finance-check";

const check = (lines: string) => {
  const r = checkFinancialText(`Facture 77\n03/11/2026\n${lines}`);
  return { verdict: r.verdict, totals: r.totals, says: r.findings.map((f) => f.message).join(" | ") };
};
const END = "Total HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00";

describe("Vérifier une facture : remises, frais, consignes et acomptes ne sont pas des erreurs", () => {
  it("remise en pied, en montant ou en pourcentage", () => {
    const foot = "TVA 20 % 16,20\nTotal TTC 97,20";
    const amount = check(`Vin 10 9,00 90,00\nRemise 10 % -9,00\nTotal HT 81,00\n${foot}`);
    expect(amount.verdict).toBe("ok");
    expect(amount.says).toContain("Somme des lignes et « Remise 10 % -9,00 » = total HT");
    expect(check(`Vin 10 9,00 90,00\nRemise 10 %\nNet HT 81,00\n${foot}`).verdict).toBe("ok");
  });

  it("frais de port compris dans le total HT", () => {
    expect(check(`Carton 4 22,00 88,00\nFrais de port 12,00\n${END}`).verdict).toBe("ok");
  });

  it("consigne hors total HT, ajoutée au net à payer", () => {
    const r = check(`Fût 2 50,00 100,00\nConsigne 2 30,00 60,00\n${END}\nConsignes 60,00\nNet à payer 180,00`);
    expect(r.verdict).toBe("ok");
    expect(r.totals.ttc).toBe("120.00");
  });

  it("acompte : le total TTC reste le TTC, le net à payer est expliqué", () => {
    const r = check(`Buffet 1 100,00 100,00\n${END}\nAcompte versé 40,00\nNet à payer 80,00`);
    expect(r).toMatchObject({ verdict: "ok", totals: { ttc: "120.00" } });
    expect(r.says).toContain("Acompte versé 40,00");
  });

  it("net à payer sans explication : à vérifier ; vraie erreur de total : toujours signalée", () => {
    expect(check(`Vin 10 10,00 100,00\n${END}\nNet à payer 150,00`).verdict).toBe("a_verifier");
    expect(check(`Vin 10 10,00 100,00\nRemise -5,00\n${END.replace("120,00", "122,00")}`).verdict).toBe("incoherent");
    expect(check(`Vin 10 9,00 90,00\nFrais de port 3,00\n${END}`).verdict).toBe("incoherent");
  });

  it("avoir : montants négatifs gardés", () => {
    const r = check("Retour riz -2 28,50 -57,00\nTotal HT -57,00\nTVA 5,5 % -3,14\nTotal TTC -60,14");
    expect(r).toMatchObject({ verdict: "ok", totals: { ht: "-57.00", ttc: "-60.14" } });
  });

  it("milliers à l'anglaise, et facture sans TVA", () => {
    const uk = check("Table 1 1,100.00 1,100.00\nTotal HT 1,100.00\nTVA 20 % 220.00\nTotal TTC 1,320.00");
    expect(uk).toMatchObject({ verdict: "ok", totals: { ht: "1100.00", ttc: "1320.00" } });
    const none = check("Total HT 500,00\nTVA non applicable, art. 293 B du CGI\nTotal à payer 500,00");
    expect(none.says).toContain("Sans TVA : HT = TTC");
  });

  it("aucun calcul possible : jamais annoncé comme juste", () => {
    expect(check("Bonjour, voici le document").verdict).toBe("a_verifier");
  });

  it("explication la plus simple, et aucune si rien ne tombe juste", () => {
    const x = (v: string, line: number) => ({ value: toDecimal(v), line });
    const list = [x("5", 1), x("7", 2), x("12", 3)];
    expect(explainGap(toDecimal("12"), list)!.map((e) => e.line)).toEqual([3]);
    expect(explainGap(toDecimal("3"), list)).toBeNull();
  });
});
