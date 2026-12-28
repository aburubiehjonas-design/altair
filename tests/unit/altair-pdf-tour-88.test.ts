/** Tour 88 : les polices d'un PDF portent dans Word et PowerPoint un nom qu'Office connaît. Règles pures. */
import { describe, expect, it } from "vitest";
import { zipSync, strFromU8, strToU8, unzipSync } from "fflate";
import { closest, placesOf, scaled, scaleOf, spacingOf, weighFrame, type Fits } from "@/lib/pdf-engine/font-fit";
import { fontOf, wordFonts } from "@/lib/pdf-engine/font-names";
import { editableSlides } from "@/lib/pdf-engine/slide-text";

describe("fontOf", () => {
  it.each([
    ["NimbusRomNo9L-Medi", "Times New Roman", true, false],
    ["ABCDEF+NimbusRomNo9L-ReguItal", "Times New Roman", false, true],
    ["NimbusSanL-Bold", "Arial", true, false],
    ["CMR10", "Times New Roman", false, false],
    ["CMBX12", "Times New Roman", true, false],
    ["SFTI1440", "Times New Roman", false, true],
    ["HelveticaNeueLTStd-Bd", "Arial", true, false],
    ["HelveticaNeueLTStd-HvIt", "Arial", true, true],
    ["HelveticaNeue-LightCondObl", "Arial Narrow", false, true],
    ["ArialNarrow-Bold", "Arial Narrow", true, false],
    ["Arial-Black", "Arial Black", false, false],
    ["GillSansMT", "Gill Sans MT", false, false],
    ["SimSun,Bold", "SimSun", true, false],
    ["MS-Mincho", "MS Mincho", false, false],
    ["PTSans-Bold", "PT Sans", true, false],
    ["ArialicHollow", "Arialic Hollow", false, false],
    ["AdvOT1415ea69.B", "Adv OT1415ea69.B", true, false],
    ["Verdana", "Verdana", false, false],
    ["Montserrat-Medium", "Montserrat", false, false],
    ["MinionPro-It", "Minion Pro", false, true],
  ])("%s", (name, font, bold, italic) => {
    expect(fontOf(name)).toEqual({ font, bold, italic });
  });
});

describe("largeur des textes", () => {
  const TEXT = "Les cagettes de tomates sont livrées avant midi";
  /** Une ligne de la page, de 100 points du bord gauche, et son cadre. */
  const page = (points: number) => {
    const words = TEXT.split(" ");
    // Une espace fait le quart de la taille du texte ; le reste va aux mots.
    const wide = (points - 2.5 * (words.length - 1)) / words.length;
    return placesOf([
      words.map((text, i) => ({ text, x0: 100 + i * (wide + 2.5), x1: 100 + i * (wide + 2.5) + wide, y0: 50, y1: 60 })),
    ]);
  };
  const frame = (name: string, x = 100) =>
    `<wp:anchor><wp:posOffset>${x * 12_700}</wp:posOffset><wp:posOffset>${50 * 12_700}</wp:posOffset><w:rPr><w:sz w:val="20"/><w:rFonts w:ascii="${name}"/></w:rPr><w:t xml:space="preserve">${TEXT}</w:t></wp:anchor>`;
  it.each([
    [185, "Times New Roman"],
    [214, "Arial"],
    [174, "Arial Narrow"],
  ])("nom de code : la largeur du texte (%s points) choisit la police", (points, font) => {
    const fits: Fits = new Map();
    const weighed = weighFrame(frame("AdvOT1ef757c0"), page(points), fits)!;
    expect(closest("AdvOT1ef757c0", fits)).toBe(font);
    expect(scaleOf(weighed, fits)).toBe(100);
  });
  it("une police plus étroite que celle d'Office : lettres resserrées, même quand le cadre ne se retrouve pas", () => {
    const fits: Fits = new Map();
    const weighed = weighFrame(frame("HelveticaNeueLTStd-Roman"), page(190), fits)!;
    const percent = scaleOf(weighed, fits);
    expect(percent).toBeGreaterThan(85);
    expect(percent).toBeLessThan(93);
    const lost = weighFrame(frame("HelveticaNeueLTStd-Roman", 300), page(190), fits)!;
    expect(lost.own).toBeNull();
    expect(Math.abs(scaleOf(lost, fits) - percent)).toBeLessThan(2);
    expect(scaled(frame("Arial"), percent)).toContain(`<w:w w:val="${percent}"/></w:rPr>`);
    expect(scaled(frame("Arial"), 100)).toBe(frame("Arial"));
  });
  it("PowerPoint : l'espace entre les lettres rend la largeur, la même pour toute la police", () => {
    const fits: Fits = new Map();
    weighFrame(frame("HelveticaNeueLTStd-Roman"), page(190), fits);
    expect(spacingOf("HelveticaNeueLTStd-Roman", fits)).toBeCloseTo(-0.047, 2);
    weighFrame(frame("Helvetica"), page(190), fits);
    expect(spacingOf("Helvetica", fits)).toBe(0);
    expect(spacingOf("Verdana", fits)).toBe(0);
  });
  it("cadre en partie gras : chaque morceau compte avec sa largeur", () => {
    const run = (text: string, bold: string) =>
      `<w:rPr><w:sz w:val="20"/>${bold}<w:rFonts w:ascii="Helvetica"/></w:rPr><w:t xml:space="preserve">${text}</w:t>`;
    const [strong, rest] = [run("Les cagettes de tomates", "<w:b/>"), run(" sont livrées avant midi", "")];
    const both = frame("Helvetica").replace(/<w:rPr>.*<\/w:t>/, () => strong + rest);
    const fits: Fits = new Map();
    // 221 points : la première moitié est grasse.
    expect(scaleOf(weighFrame(both, page(221), fits)!, fits)).toBe(100);
    expect(weighFrame(both.replace('"20"', '"30"'), page(221), fits)).toBeNull();
  });
  it("une police aux largeurs inconnues n'est ni remplacée ni étirée", () => {
    const fits: Fits = new Map();
    const weighed = weighFrame(frame("Verdana"), page(190), fits)!;
    expect(closest("Verdana", fits)).toBeUndefined();
    expect(scaleOf(weighed, fits)).toBe(100);
  });
});

describe("cadres de Word", () => {
  const run = (font: string, more = "") =>
    `<w:rPr><w:sz w:val="16"/>${more}<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/></w:rPr>`;
  it("nom d'Office, gras ajouté une seule fois", () => {
    expect(wordFonts(run("HelveticaNeueLTStd-Bd"))).toBe(
      '<w:rPr><w:sz w:val="16"/><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:b/></w:rPr>',
    );
    expect(wordFonts(run("HelveticaNeueLTStd-Bd", "<w:b/><w:bCs/>")).match(/<w:b\/>/g)).toHaveLength(1);
  });
  it("une police qui porte déjà son nom d'Office ne change pas", () => {
    expect(wordFonts(run("Calibri"))).toBe(run("Calibri"));
    expect(wordFonts("<w:rPr></w:rPr>")).toBe("<w:rPr></w:rPr>");
  });
});

describe("lignes d'une diapositive", () => {
  const E = 12_700;
  /** Zone de LibreOffice : `w` est la largeur annoncée, dans une police de secours. */
  const zone = (x: number, y: number, w: number, said: string, size = 9) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="a"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x * E)}" y="${y * E}"/><a:ext cx="${Math.round(w * E)}" cy="${11 * E}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr lIns="0"/><a:p><a:r><a:rPr sz="${size * 100}"><a:latin typeface="Arial"/></a:rPr><a:t>${said}</a:t></a:r></a:p></p:txBody></p:sp>`;
  /** Mots d'une ligne du PDF : [début, fin, mot]. */
  const line = (y: number, words: [number, number, string][]) =>
    words.map(([x0, x1, text]) => ({ x0, x1, y0: y, y1: y + 9, text }));
  const texts = async (page: ReturnType<typeof line>[], ...zones: string[]) => {
    const made = await editableSlides(
      zipSync({ "ppt/slides/slide1.xml": strToU8(`<p:sld><p:spTree>${zones.join("")}</p:spTree></p:sld>`) }),
      [page],
    );
    const xml = strFromU8(unzipSync(made!.file)["ppt/slides/slide1.xml"]!);
    return xml
      .split("<a:p>")
      .slice(1)
      .map((p) => [...p.matchAll(/<a:t>([^<]*)/g)].map((m) => m[1]).join(""));
  };
  it("deux phrases de la même ligne, annoncées trop larges, gardent leur espace et leur ordre", async () => {
    const page = [
      line(100, [
        [50, 70, "Les"],
        [73, 110, "tomates."],
        [114, 126, "Le"],
        [129, 150, "pain."],
      ]),
    ];
    expect(await texts(page, zone(50, 100, 75, "Les tomates."), zone(114, 100, 45, "Le pain."))).toEqual([
      "Les tomates. Le pain.",
    ]);
  });
  it("les points d'un formulaire suivent leur texte", async () => {
    const page = [
      line(100, [
        [50, 90, "Total"],
        [100, 102, "."],
        [112, 114, "."],
      ]),
    ];
    const zones = [zone(50, 100, 45, "Total"), zone(100, 100, 9, "."), zone(112, 100, 9, "."), zone(124, 100, 9, ".")];
    expect(await texts(page, ...zones)).toEqual(["Total . . ."]);
  });
  it("un changement de police au milieu d'une phrase garde son espace, pas une lettre isolée", async () => {
    const two = zone(50, 100, 90, "Lebon").replace(
      "</a:r>",
      '</a:r><a:r><a:rPr i="1" sz="900"><a:latin typeface="Arial"/></a:rPr><a:t>pain</a:t></a:r><a:r><a:rPr sz="900"><a:latin typeface="Arial"/></a:rPr><a:t>s</a:t></a:r>',
    );
    const page = [
      line(100, [
        [50, 75, "Lebon"],
        [78, 100, "pains"],
      ]),
    ];
    expect(await texts(page, two)).toEqual(["Lebon pains"]);
  });
  it("une lettrine ne grossit pas la ligne qui la suit", async () => {
    const said = "ne ligne de texte assez longue";
    const words = said.split(" ").map((w, i): [number, number, string] => [66 + i * 25, 88 + i * 25, w]);
    const page = [line(102, words), line(114, [[66, 88, "encore"]])];
    const made = await texts(page, zone(50, 100, 15, "U", 12), zone(66, 102, 150, said), zone(66, 114, 30, "encore"));
    expect(made).toEqual(["U", `${said} encore`]);
  });
});
