import { describe, expect, it } from "vitest";
import { fontOf, wordFonts } from "@/lib/pdf-engine/font-names";
import { joinedLetters } from "@/lib/pdf-engine/office-place";
import { dotted } from "@/lib/pdf-engine/parse";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { cellWords } from "@/lib/pdf-engine/cell-marks";
import type { PlacedWord } from "@/lib/pdf-engine/rows";

/** Un mot de lettres larges de 8 points ; `cut` : rang de la première lettre du second geste, `gap` : blanc qui les sépare. */
function word(text: string, y: number, cut: number, gap: number, show: number) {
  const letters = [...text].map((_, i) => {
    const x0 = 50 + i * 8 + (i >= cut ? gap : 0);
    return { x0, x1: x0 + 8, y, show: show + (i >= cut ? 1 : 0) };
  });
  const placed: PlacedWord = { text, x0: 50, x1: letters.at(-1)!.x1, y0: y - 9, y1: y + 2 };
  return { placed, letters };
}
const cells = (...list: ReturnType<typeof word>[]) =>
  cellWords(
    list.map((w) => w.placed),
    list.flatMap((w) => w.letters),
  ).map((w) => w.text);

describe("« PDF en Excel » : un titre en capitales écrit en deux gestes", () => {
  it("garde le mot entier quand une seule lettre est à part", () => {
    expect(cells(word("MARCO", 50, 4, 0.6, 0), word("SALLE", 80, 4, 0.6, 2), word("MENU", 110, 1, 0.6, 4))).toEqual([
      "MARCO",
      "SALLE",
      "MENU",
    ]);
  });

  it("coupe toujours deux nombres et deux codes voisins", () => {
    expect(cells(word("98300", 50, 2, 0.6, 0), word("45210", 80, 2, 0.6, 2))).toEqual(["98", "300", "45", "210"]);
    expect(cells(word("PARISNICE", 50, 5, 0.6, 0), word("LILLEMETZ", 80, 5, 0.6, 2))).toEqual([
      "PARIS",
      "NICE",
      "LILLE",
      "METZ",
    ]);
  });
});

/** Un cadre d'une lettre, écrit comme LibreOffice ; `x` et `y` en points. */
const letter = (c: string, x: number, y: number, { edge = 0, font = "CCHNormal8", more = "" } = {}) => {
  const text = `<w:txbxContent><w:p><w:pPr><w:bidi w:val="0"/></w:pPr><w:r><w:rPr><w:sz w:val="20"/><w:rFonts w:ascii="${font}"/></w:rPr><w:t>${c}</w:t></w:r></w:p></w:txbxContent>`;
  return `<mc:AlternateContent><mc:Choice><wp:anchor relativeHeight="${x}"><wp:positionH relativeFrom="column"><wp:posOffset>${x * 12700}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${y * 12700}</wp:posOffset></wp:positionV><wp:extent cx="${6 * 12700}" cy="146685"/><wp:effectExtent l="0" t="0" r="${edge}" b="0"/><wp:docPr id="${x}" name="Shape${x}"></wp:docPr><a:ext cx="${6 * 12700}" cy="146520"/>${more}${text}</wp:anchor></mc:Choice><mc:Fallback><v:shape id="s" ID="Shape${x}" style="position:absolute;margin-left:${x}pt;margin-top:${y}pt;width:6pt;height:11.5pt">${text}</v:shape></mc:Fallback></mc:AlternateContent>`;
};
const line = (text: string, y: number, options = {}) =>
  [...text].map((c, i) => letter(c === "&" ? "&amp;" : c, 50 + 6 * i, y, options)).join("");
const FILLER = Array.from({ length: 12 }, (_, i) => line("Remplissage", 100 + 12 * i)).join("");
const textsOf = (xml: string) =>
  [...xml.matchAll(/<mc:Choice>.*?<w:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1]).filter((t) => t !== "Remplissage");

describe("« PDF en Word, même mise en page » : une page écrite lettre par lettre", () => {
  it("réunit les lettres d'une ligne dans un seul cadre, dans les deux écritures du cadre", async () => {
    const out = await parMorceaux(joinedLetters(line("Prix & taxes", 40) + FILLER));
    expect(textsOf(out)).toEqual(["Prix &amp; taxes"]);
    expect(out.match(/<mc:AlternateContent>/g)).toHaveLength(13);
    expect(out).toContain(`<wp:extent cx="${12 * 6 * 12700}"`);
    expect(out).toContain("margin-left:50pt;margin-top:40pt;width:72pt;");
    expect(out.match(/Prix &amp; taxes/g)).toHaveLength(2);
  });

  it("ne tient pas compte du débord d'une lettre, mais sépare deux colonnes, deux lignes et deux polices", async () => {
    const out = await parMorceaux(
      joinedLetters(
        letter("o", 50, 10) +
          letter("f", 56, 10, { edge: 1905 }) +
          letter("A", 200, 10) +
          letter("B", 206, 22) +
          letter("C", 212, 22, { font: "CCHBold8" }) +
          FILLER,
      ),
    );
    expect(textsOf(out)).toEqual(["of", "A", "B", "C"]);
  });

  it("laisse telle quelle une page ordinaire, et un texte écrit de droite à gauche", async () => {
    const few = line("Prix", 40);
    expect(await parMorceaux(joinedLetters(few))).toBe(few);
    const hebrew = line("שלום", 40).replaceAll('<w:bidi w:val="0"/>', '<w:bidi w:val="1"/>');
    expect(textsOf(await parMorceaux(joinedLetters(hebrew + FILLER)))).toEqual([..."שלום"]);
  });

  it("retrouve le gras que le nom de la police annonce", () => {
    const props = '<w:rPr><w:b w:val="false"/><w:i w:val="false"/><w:rFonts w:ascii="CCHBold8"/></w:rPr>';
    expect(wordFonts(props, () => "Arial")).toBe(
      '<w:rPr><w:i w:val="false"/><w:rFonts w:ascii="Arial"/><w:b/></w:rPr>',
    );
    expect(fontOf("CCHCourier10").font).toBe("Courier New");
  });

  it("rend les points de conduite dont la police tait le nom", () => {
    expect(dotted("Total\u007f\u007f\u007f\u007f12 \u007fa")).toBe("Total....12  a");
  });
});
