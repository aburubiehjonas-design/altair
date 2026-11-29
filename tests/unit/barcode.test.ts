import { describe, expect, it } from "vitest";
import { gs1CheckDigit, normalizeBarcode } from "@/lib/stock/barcode";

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
