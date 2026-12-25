import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { foreignLetters, pdfPen, visualOrder } from "@/lib/documents/pdf-scripts";

const pens = async (content: unknown) => {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, reg, bold, pen: await pdfPen(doc, content, reg, bold) };
};

describe("autres écritures dans les PDF (C06-156)", () => {
  it("laisse une ligne latine ou chinoise telle quelle", () => {
    expect(visualOrder("Café (2) 酱油")).toEqual(["Café (2) 酱油"]);
  });
  it("range un texte arabe de droite à gauche, ses nombres de gauche à droite", () => {
    expect(visualOrder("Nom : محمد علي, chef").join("")).toBe("Nom : علي محمد, chef");
    expect(visualOrder("غرفة 12,50").join("|")).toBe("12,50| |غرفة");
    expect(visualOrder("محمد (غرفة 12) puis").join("")).toBe("(12 غرفة) محمد puis");
    expect(visualOrder("Personne (محمد)").join("")).toBe("Personne (محمد)");
  });
  it("ne cherche une autre police que pour les lettres sans équivalent", async () => {
    const { reg } = await pens([]);
    const set = new Set(reg.getCharacterSet());
    expect(
      [...foreignLetters([{ a: ["Łukasz ✓ 👍 é", { b: "王 Иван" }], png: new Uint8Array(9) }], set)].sort(),
    ).toEqual([..."王Иван"].sort());
  });
  it("garde les voyelles et les tons thaïs, pas les accents latins isolés (C06-165)", async () => {
    const { reg } = await pens([]);
    const set = new Set(reg.getCharacterSet());
    expect([...foreignLetters(["ที่", "x\u0323\u0301", "김"], set)].sort()).toEqual([..."ที่김"].sort());
  });
  it("n'ajoute aucune police à un document en alphabet latin", async () => {
    const { pen, reg } = await pens(["Hygiène, Łukasz"]);
    expect(pen.knows("王")).toBe(false);
    expect(pen.width("Hygiène", reg, 10)).toBe(reg.widthOfTextAtSize("Hygiène", 10));
  });
});
