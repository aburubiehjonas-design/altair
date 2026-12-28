import { describe, expect, it } from "vitest";
import { unicodeOf, unnamedFonts } from "@/lib/pdf-engine/named-letters";
import { macRoman, winAnsi } from "@/lib/pdf-engine/text-edit";

// Chantier 20, tour 101 : lettres accentuées d'un PDF fait avec Word, copiées dans Chrome après « Compresser ».
describe("lettres nommées", () => {
  it("polices TrueType simples sans table Unicode", () => {
    const listing = [
      "name                                 type              encoding         emb sub uni object ID",
      "------------------------------------ ----------------- ---------------- --- --- --- ---------",
      "ABCDEE+Calibri                       TrueType          WinAnsi          yes yes no       3  0",
      "ABCDEE+Calibri-Bold                  CID TrueType      Identity-H       yes yes yes     11  0",
      "ABCDEE+Cambria                       TrueType          MacRoman         yes yes yes     12  0",
      "ZFYHGD+ArialMT                       Type 1C           WinAnsi          yes yes no       9  0",
    ].join("\n");
    expect(unnamedFonts(listing)).toEqual([{ name: "Calibri", encoding: "WinAnsi" }]);
  });
  it("chaque code dit sa lettre, selon le codage", () => {
    expect(unicodeOf(winAnsi)).toContain("<e9> <00e9>");
    expect(unicodeOf(winAnsi)).toContain("<80> <20ac>");
    expect(unicodeOf(winAnsi)).not.toContain("<81>");
    expect(unicodeOf(macRoman)).toContain("<8e> <00e9>");
    expect(unicodeOf(winAnsi)).toContain("100 beginbfchar");
  });
});
