import { describe, expect, it } from "vitest";
import { gs1CheckDigit, expandUpcE, normalizeBarcode } from "@/lib/stock/barcode";

describe("codes-barres produits", () => {
  it("clé de contrôle GS1", () => {
    expect(gs1CheckDigit("301762042200")).toBe(3); // 3017620422003
    expect(gs1CheckDigit("9638507")).toBe(4); // EAN-8 96385074
    expect(gs1CheckDigit("03600029145")).toBe(2); // UPC-A 036000291452
  });

  it("normalise : espaces retirés, UPC-A et GTIN-14 ramenés à l'EAN-13", () => {
    expect(normalizeBarcode(" 3017620 422003 ")).toBe("3017620422003");
    expect(normalizeBarcode("96385074")).toBe("96385074");
    expect(normalizeBarcode("036000291452")).toBe("0036000291452");
    expect(normalizeBarcode("03017620422003")).toBe("3017620422003");
    expect(normalizeBarcode("")).toBeNull();
    expect(normalizeBarcode(null)).toBeNull();
  });

  it("refuse les codes mal lus ou mal tapés", () => {
    expect(() => normalizeBarcode("3017620422004")).toThrow(/clé de contrôle/);
    expect(() => normalizeBarcode("12345")).toThrow(/8, 12, 13 ou 14/);
    expect(() => normalizeBarcode("30176204220A3")).toThrow(/chiffres uniquement/);
  });
});

// Audit 60 métiers A-37 (v0.556) : UPC-E développé en UPC-A, puis forme EAN-13.
describe("UPC-E", () => {
  it("développe selon la règle GS1 et vérifie la clé", () => {
    expect(expandUpcE("01234565")).toBe("012345000065");
    expect(normalizeBarcode(expandUpcE("01234565")!)).toBe("0012345000065");
    expect(expandUpcE("01234564")).toBeNull(); // clé fausse
    expect(expandUpcE("21234565")).toBeNull(); // système 0 ou 1 seulement
  });
});
