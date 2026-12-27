import { describe, expect, it } from "vitest";
import { gs1CheckDigit } from "@/lib/stock/barcode";
import { lireGs1, lotDuCode, uniteDuCarton } from "@/lib/stock/gs1";

const GS = "\u001d";
const carton = "1301762042200" + gs1CheckDigit("1301762042200");

describe("étiquette GS1 d'un carton (appli HACCP, tour 147)", () => {
  it("produit, date limite et lot, avec ou sans le préfixe de la douchette", () => {
    const attendu = { gtin: carton, dlc: "2027-01-15", lot: "L4502B" };
    const code = `01${carton}1727011510L4502B`;
    expect(lireGs1(code)).toEqual(attendu);
    expect(lireGs1(`]C1${code}`)).toEqual(attendu);
    expect(lireGs1(`${GS}${code}`)).toEqual(attendu);
    expect(lireGs1(`(01)${carton}(17)270115(10)L4502B`)).toEqual(attendu);
  });

  it("lot placé avant la date : lu grâce au séparateur, laissé vide sans lui", () => {
    expect(lireGs1(`01${carton}10L4502B${GS}17270115`)).toEqual({ gtin: carton, dlc: "2027-01-15", lot: "L4502B" });
    expect(lireGs1(`01${carton}10L4502B17270115`)).toEqual({ gtin: carton, dlc: null, lot: null });
  });

  it("DDM, jour 00, poids, et date impossible", () => {
    expect(lireGs1(`01${carton}15270200310300125010A1`)).toEqual({ gtin: carton, dlc: "2027-02-28", lot: "A1" });
    expect(lireGs1(`01${carton}17271399`)?.dlc).toBeNull();
  });

  it("une unité dans l'étiquette reprend la forme EAN-13 des fiches", () => {
    expect(lireGs1("0103017620422003")?.gtin).toBe("3017620422003");
  });

  it("refuse un code mal lu, un EAN simple ou un code interne", () => {
    expect(lireGs1(`01${carton.slice(0, 13)}${(Number(carton[13]) + 1) % 10}17270115`)).toBeNull();
    expect(lireGs1("3017620422003")).toBeNull();
    expect(lireGs1("10COLIS-INTERNE-88")).toBeNull();
    expect(lireGs1("003456789012345678")).toBeNull();
    expect(lireGs1("")).toBeNull();
  });

  it("deuxième code du carton, sans produit : date et lot", () => {
    expect(lireGs1("1727011510L4502B")).toEqual({ gtin: null, dlc: "2027-01-15", lot: "L4502B" });
  });

  it("unité contenue dans le carton", () => {
    expect(uniteDuCarton(carton)).toBe("3017620422003");
    expect(uniteDuCarton("3017620422003")).toBeNull();
    expect(uniteDuCarton("9" + carton.slice(1))).toBeNull();
  });

  it("douchette pointée sur un champ « lot » : seul le lot reste, un lot ordinaire n'est jamais touché", () => {
    expect(lotDuCode(`01${carton}1727011510L4502B`)).toBe("L4502B");
    for (const lot of ["L4502B", "3017620422003", "2027011510", "10-4502", `01${carton}17270115`, ""])
      expect(lotDuCode(lot)).toBe(lot);
  });
});
