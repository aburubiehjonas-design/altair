import { describe, expect, it } from "vitest";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";

const check = (head: string, rows: string) =>
  checkFinancialText(
    `Facture\n${head}\n${rows}\nRiz  2  20,00  40,00\nTotal HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00`,
  );

describe("Tour 132 : remises en euros, prix brut et prix net", () => {
  const NET = "Désignation  Qté  P.U. brut  Rem. %  P.U. net  Montant HT";
  it("montant calculé sur le prix brut : la remise est oubliée", () => {
    const { verdict, findings } = check(NET, "Tomate  10  6,00  10 %  5,40  60,00");
    expect(verdict).toBe("a_verifier");
    expect(findings.map((f) => f.message).join()).toContain("54,00 attendu");
    expect(check(NET, "Tomate  10  8,00  25 %  6,00  60,00").verdict).toBe("ok");
    expect(check(NET, "Tomate  10  6,00  6,00  60,00").verdict).toBe("ok");
  });
  it("remise écrite « 25,00 » sans son signe", () => {
    const head = "Désignation  Qté  P.U. HT  Rem. %  TVA  Montant HT";
    expect(check(head, "Tomate  4  20,00  25,00  5,5 %  60,00").verdict).toBe("ok");
    expect(check(head, "Tomate  4  15,00  25,00  5,5 %  60,00").verdict).toBe("a_verifier");
    expect(check(head, "Tomate  4  15,00  0,00  5,5 %  60,00").verdict).toBe("ok");
  });
  it.each(["Remise €", "Rem. (€)", "Remise EUR"])("colonne « %s »", (name) => {
    const head = `Désignation  Qté  P.U. HT  ${name}  Montant HT`;
    expect(check(head, "Tomate  4  20,00  20,00  60,00").verdict).toBe("ok");
    expect(check(head, "Tomate  4  17,00  2,00  60,00").verdict).toBe("ok");
    expect(check(head, "Tomate  4  15,00  60,00").verdict).toBe("ok");
    expect(check(head, "Crème 25 %  4  20,00  20,00  60,00").verdict).toBe("ok");
    const forgotten = check(head, "Tomate  4  15,00  3,50  60,00");
    expect(forgotten.verdict).toBe("a_verifier");
    expect(forgotten.findings.map((f) => f.message).join()).toContain("Remise de 3,50 € écrite mais pas déduite");
    expect(check(head, "Tomate  4  20,00  12,00  60,00").verdict).not.toBe("ok");
  });
});
