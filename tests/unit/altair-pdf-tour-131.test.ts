import { describe, expect, it } from "vitest";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";
import { cleanFigure, seated } from "@/lib/pdf-engine/scan-words";
import { readMeasure } from "@/lib/pdf-engine/tables";

const FOOT = "Total HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00";
const HEAD = "Désignation   Qté   PU HT   Rem.   TVA   Total HT";
const check = (rows: string, head = "") => checkFinancialText(`Facture\n${head}\n${rows}\n${FOOT}`);

describe("Tour 131 : factures aux colonnes plus riches", () => {
  it.each(["3kg", "3u", "3L", "3pce", "3 kg"])("la quantité « %s » est lue", (quantity) => {
    const { verdict, lines } = check(`Farine T55 25kg ${quantity} 20,00 60,00\nRiz 2 20,00 40,00`);
    expect(verdict).toBe("ok");
    expect(lines[0]!.quantity).toBe("3");
  });
  it("une ligne fausse le reste, même avec « 1L » dans son nom", () => {
    expect(check("Eau gazeuse 1L 2 60,00 60,00\nRiz 2 20,00 40,00").verdict).toBe("a_verifier");
    expect(check("Farine 3kg 20,00 65,00\nRiz 2 20,00 40,00").verdict).toBe("incoherent");
  });
  it("un « % » dans le nom ne cache pas la remise", () => {
    const { verdict, lines } = check("Crème 30 % 6 12,50 20 % 5,5 % 60,00\nRiz 2 20,00 40,00", HEAD);
    expect(verdict).toBe("ok");
    expect(lines[0]!.discountPct).toBe("20");
  });
  it("remise d'une colonne « Rem. » écrite sans son signe", () => {
    expect(check("Beurre doux 3 25,00 20 5,5 60,00\nRiz 2 20,00 20 40,00", HEAD).verdict).toBe("ok");
    expect(check("Beurre doux 3 25,00 20 5,5 61,00\nRiz 2 20,00 20 40,00", HEAD).verdict).toBe("incoherent");
  });
  it("une virgule lue « : », ou perdue, est à relire", () => {
    expect(check("Farine 3 20,00 60:00\nRiz 2 20,00 40,00").verdict).toBe("a_verifier");
    expect(check("Farine 3 20,00 60012\nRiz 2 20,00 40,00").verdict).toBe("a_verifier");
  });
  it("un montant scanné est nettoyé, une heure non", () => {
    expect(["2:522,71", "576,05:", "10:30", "5:722"].map(cleanFigure)).toEqual([
      "2 522,71",
      "576,05",
      "10:30",
      "5:722",
    ]);
    expect([readMeasure("9u"), readMeasure("9 u")].map((m) => m?.number)).toEqual(["9", "9"]);
  });
  it("une tache à côté d'un chiffre ne le décale pas de sa ligne", () => {
    const word = (text: string, x: number, y: number, w: number, h: number, line: number) =>
      ({ text, conf: 90, page: 1, line, box: { x, y, w, h } }) as never;
    const words = [
      word("Total", 0, 100, 60, 24, 1),
      word("HT", 70, 100, 30, 24, 1),
      word("~", 200, 96, 10, 5, 2),
      word("7", 220, 100, 14, 24, 2),
      word("513,44", 242, 100, 84, 28, 3),
    ];
    expect(seated(words).map((w) => w.text)).toContain("7 513,44");
  });
});
