import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { lettresIllisibles, pdfText, WINANSI } from "@/lib/documents/pdf-text";

/** Tour 70 : l'écran prévient avant d'imprimer « ???? ». */
describe("étiquettes : alphabets que l'imprimante n'écrit pas", () => {
  it("le jeu connu de l'écran est celui de la police du PDF", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const pdf = new Set(font.getCharacterSet());
    expect([...pdf].filter((c) => !WINANSI.has(c))).toEqual([]);
    for (const t of ["饺子 porc", "Привет", "مريم", "Łukasz", "crème brûlée 🍮", "bœuf ≤ 4 °C"])
      expect(!!lettresIllisibles(t)).toBe(pdfText(t, pdf).includes("?"));
  });
  it("montre les seules lettres en cause", () => {
    expect(lettresIllisibles("Raviolis 饺子")).toBe("饺子");
    expect(lettresIllisibles("Привет")).toBe("Привет");
  });
  it.each(["Bœuf bourguignon", "Yiğit", "Nguyễn", "Ça va ?", "tarte 🍓", "", "e\u0301te\u0301"])(
    "« %s » s'imprime",
    (t) => expect(lettresIllisibles(t)).toBe(""),
  );
});
