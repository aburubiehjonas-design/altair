import { describe, expect, it } from "vitest";
import { familyKey, findFont, pickFont, type PdfFont } from "@/lib/carte/fonts";
import { cssFont, cssFontName, fontFromName } from "@/lib/carte/rules";

const font = (ref: string, family: string, chars: string): PdfFont => ({ ref, family, bytes: new Uint8Array(), chars: new Set([...chars].map((c) => c.codePointAt(0)!)) });

describe("ma carte : polices d'origine (v0.305)", () => {
  // Comme une carte Canva : une même police coupée en plusieurs sous-ensembles, dont un sans certains chiffres.
  const fonts = new Map([
    ["AAAAAA+CAGenerated", font("AAAAAA+CAGenerated", "alice", "COCKTAILSabcdefghijklmnoprstu0125,€")],
    ["BAAAAA+Alice-Regular", font("BAAAAA+Alice-Regular", "alice", "0123456789,.€ÉéèabcdefghilmnorstuCOKTAILS")],
    ["CAAAAA+Fraunces9pt-Regular", font("CAAAAA+Fraunces9pt-Regular", "fraunces9pt", "SIGNATURES")],
  ]);
  it("famille : préfixe de sous-ensemble et graisse « Regular » ignorés", () => {
    expect(familyKey("BAAAAA+Alice-Regular")).toBe("alice");
    expect(familyKey("Alice Regular")).toBe("alice");
    expect(familyKey("Fraunces9pt-Regular")).toBe("fraunces9pt");
  });
  it("la police d'origine quand elle a tous les caractères (espaces non comptés)", () => {
    expect(pickFont(fonts, "AAAAAA+CAGenerated", "COCKTAILS 12,50 €")?.ref).toBe("AAAAAA+CAGenerated");
  });
  it("sinon une police de la même famille qui les a (chiffres, accents)", () => {
    expect(pickFont(fonts, "AAAAAA+CAGenerated", "13,90 €")?.ref).toBe("BAAAAA+Alice-Regular");
    expect(pickFont(fonts, "AAAAAA+CAGenerated", "COCKTAILS Été")?.ref).toBe("BAAAAA+Alice-Regular");
  });
  it("sinon rien (police standard) ; jamais une police d'une autre famille", () => {
    expect(pickFont(fonts, "CAAAAA+Fraunces9pt-Regular", "SIGNATURES 2026")).toBeNull();
    expect(pickFont(fonts, "AAAAAA+CAGenerated", "Ωmega")).toBeNull();
    expect(pickFont(fonts, undefined, "abc")).toBeNull();
  });
  it("nom lu sans le préfixe de sous-ensemble : police retrouvée", () => {
    expect(findFont(fonts, "Alice-Regular")?.ref).toBe("BAAAAA+Alice-Regular");
    expect(findFont(fonts, "Inconnue")).toBeUndefined();
  });
  it("aperçu : police d'origine, puis sa famille, puis la police standard", () => {
    const f = fontFromName("AAAAAA+CAGenerated");
    expect(f.ref).toBe("AAAAAA+CAGenerated");
    expect(cssFontName("AAAAAA+CAGenerated")).toBe("carte-AAAAAA_CAGenerated");
    expect(cssFont(f, { "AAAAAA+CAGenerated": ["AAAAAA+CAGenerated", "BAAAAA+Alice-Regular"] }).fontFamily)
      .toBe(`"carte-AAAAAA_CAGenerated", "carte-BAAAAA_Alice-Regular", Helvetica, Arial, 'Liberation Sans', sans-serif`);
    expect(cssFont({ serif: true, bold: false, italic: false }).fontFamily.startsWith("'Times New Roman'")).toBe(true);
    expect(fontFromName("ABC def").ref).toBeUndefined(); // espace : non retenu
  });
});
