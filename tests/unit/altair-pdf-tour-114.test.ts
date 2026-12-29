import { describe, expect, it } from "vitest";
import { asideNote } from "@/lib/pdf-engine/aside";
import { faintXml, onPaper } from "@/lib/pdf-engine/faint";

describe("filigranes à la conversion (chantier 20, tours 113 et 114)", () => {
  const faint = new Map([["01f201", { rgb: "ff0000", alpha: 0.2 }]]);
  it("couleur vue sur le papier", () => {
    expect(onPaper({ rgb: "ff0000", alpha: 0.2 })).toBe("ffcccc");
    expect(onPaper({ rgb: "000000", alpha: 1 })).toBe("000000");
  });
  it("seules les couleurs repères changent", () => {
    const other = '<a:srgbClr val="0000FF"/><w:rPr><w:color w:val="112233"/></w:rPr>';
    expect(faintXml(other, faint)).toBe(other);
    expect(faintXml('<a:srgbClr val="01F201"/>', faint)).toBe(
      '<a:srgbClr val="ff0000"><a:alpha val="20000"/></a:srgbClr>',
    );
    expect(faintXml('<w:rPr><w:color w:val="01F201"/></w:rPr>', faint)).toBe(
      '<w:rPr><w:color w:val="ffcccc"/></w:rPr>',
    );
  });
  it("une même mention n'est dite qu'une fois, avec ses pages", () => {
    const page = { level: "", slanted: "COPIE" };
    const pages = new Map([
      [1, page],
      [2, page],
      [3, { level: "", slanted: "BROUILLON" }],
    ]);
    expect(asideNote(pages, "non repris")).toBe(
      "Texte en biais (filigrane, tampon), non repris : « COPIE » (pages 1 et 2), « BROUILLON » (page 3).",
    );
  });
});
