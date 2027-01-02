import { describe, expect, it } from "vitest";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";

const invoice = (lines: string[], totals: string[]) =>
  ["Désignation            Qté     PU HT     Montant HT", ...lines, "", ...totals].join("\n");
const LINES = ["Filet de boeuf            3     20,00     60,00", "Vin rouge            2     50,00     100,00"];
const TOTALS = ["Total HT     160,00", "Total TVA     23,30", "Total TTC     183,30"];
const verdict = (text: string) => checkFinancialText(text).verdict;

// Chantier 20, tour 118 : tableau de TVA lu quel que soit l'ordre de ses colonnes.
describe("tableau de TVA", () => {
  const tables: Record<string, [string, (tva: string) => string[]]> = {
    "code devant": [
      "Code  Taux  Base HT  Montant TVA",
      (t) => ["1   5,5 %   60,00   3,30", `3   20 %   100,00   ${t}`],
    ],
    "code en lettre, sans %": [
      "Code TVA  Taux  Base  Montant",
      (t) => ["A   5,5   60,00   3,30", `C   20   100,00   ${t}`],
    ],
    "base devant": ["Base HT   Taux   Montant TVA", (t) => ["60,00   5,5 %   3,30", `100,00   20 %   ${t}`]],
    "TTC au bout": [
      "TVA   Base HT   Montant TVA   Total TTC",
      (t) => ["5,5 %   60,00   3,30   63,30", `20 %   100,00   ${t}   120,00`],
    ],
  };
  it.each(Object.entries(tables))("%s : juste reste juste, fausse est vue", (_, [head, rows]) => {
    expect(checkFinancialText(invoice(LINES, [head, ...rows("20,00"), ...TOTALS]))).toMatchObject({
      verdict: "ok",
      totals: {
        vatByRate: [
          { rate: "5.5", amount: "3.30" },
          { rate: "20", amount: "20.00" },
        ],
      },
    });
    expect(verdict(invoice(LINES, [head, ...rows("22,00"), ...TOTALS]))).toBe("incoherent");
  });
});

it("code de TVA après le montant : une quantité de 1 ne le prend pas pour le montant", () => {
  const lines = ["Saumon 3/4            1     31,06     31,06     3", "Huile            2     10,00     20,00     3"];
  const totals = ["Total HT     51,06", "TVA 20 %     10,21", "Total TTC     61,27"];
  expect(verdict(invoice(lines, totals))).toBe("ok");
  expect(verdict(invoice(["Saumon 3/4            1     31,06     32,06     3", lines[1]!], totals))).toBe("incoherent");
});

it("« 10 % » dans la colonne TVA n'est pas une remise ; annoncé comme remise, il en est une", () => {
  const text = (column: string) =>
    [
      `Article     Qté     PU HT     ${column}     Montant`,
      "Huile     10     1,06     10 %     9,54",
      "TVA 20 %     1,91",
      "Total TTC     11,45",
    ].join("\n");
  expect(verdict(text("TVA"))).toBe("a_verifier");
  expect(verdict(text("Remise"))).toBe("ok");
});

it("deux taux sans leur base : un taux échangé se voit au total HT", () => {
  const totals = (rate: string) => [
    "Total HT     160,00",
    `TVA ${rate} %     3,30`,
    "TVA 20 %     20,00",
    "Total TTC     183,30",
  ];
  expect(verdict(invoice(LINES, totals("5,5")))).toBe("ok");
  expect(verdict(invoice(LINES, totals("10")))).toBe("a_verifier");
  // Une consigne sans TVA explique que le total HT dépasse les bases.
  const deposit = [
    "Consigne     40,00",
    "Total HT     200,00",
    "TVA 5,5 %     3,30",
    "TVA 20 %     20,00",
    "Total TTC     223,30",
  ];
  expect(verdict(invoice(LINES, deposit))).toBe("ok");
});
