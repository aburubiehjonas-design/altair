import { describe, expect, it } from "vitest";
import { Encodings, Font, FontNames } from "@pdf-lib/standard-fonts";
import { STANDARD_WIDTHS, WINANSI_CHARS } from "@/lib/typo/standard-widths";

// Les chasses recopiées pour l'aperçu dans le navigateur (audit performance v0.646) sont celles du PDF, caractère par caractère.
describe("chasses des polices standard", () => {
  it("même jeu de caractères que WinAnsi", () => {
    let all = "";
    for (let cp = 0; cp <= 0x10ffff; cp++)
      if (Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) all += String.fromCodePoint(cp);
    expect(WINANSI_CHARS).toBe(all);
  });
  it("mêmes chasses que @pdf-lib/standard-fonts", () => {
    const names = {
      helvetica: FontNames.Helvetica,
      helveticaBold: FontNames.HelveticaBold,
      times: FontNames.TimesRoman,
      timesBold: FontNames.TimesRomanBold,
    } as const;
    for (const [k, n] of Object.entries(names)) {
      const f = Font.load(n);
      const expected = [...WINANSI_CHARS].map((ch) =>
        Number(f.getWidthOfGlyph(Encodings.WinAnsi.encodeUnicodeCodePoint(ch.codePointAt(0)!).name) ?? 500),
      );
      expect(STANDARD_WIDTHS[k as keyof typeof names]).toEqual(expected);
    }
  });
});
