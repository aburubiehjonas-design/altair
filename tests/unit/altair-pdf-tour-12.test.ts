import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { applyGuide, keptMarks, readGuide, type Bookmark } from "@/lib/pdf-engine/bookmarks";
import { inkOf, whiten } from "@/lib/pdf-engine/ink";
import type { Raster } from "@/lib/pdf-engine/page-raster";
import { eraseWords, pieces } from "@/lib/pdf-engine/scan-slides";
import { columnNumber, fitFor, fitSheets, hasPrintSetup, sheetWidth } from "@/lib/pdf-engine/sheet-fit";
import { shownPpi } from "@/lib/pdf-engine/shrink-images";

const mark = (title: string, page: number | null, kids: Bookmark[] = []): Bookmark => ({
  title,
  to: page ? { page, view: ["Fit"] } : null,
  open: true,
  kids,
});

describe("Signets d'un document découpé", () => {
  it("un chapitre retiré disparaît avec son titre, ses sous-chapitres gardés remontent", () => {
    const marks = [mark("Un", 1), mark("Secret", 2, [mark("Deux bis", 3)]), mark("Annexes", null, [mark("Quatre", 4)])];
    const kept = keptMarks(marks, (n) => (n >= 3 ? n - 2 : undefined));
    expect(kept.map((m) => [m.title, m.to?.page ?? null, m.kids.map((k) => k.title)])).toEqual([
      ["Deux bis", 1, []],
      ["Annexes", null, ["Quatre"]],
    ]);
  });

  it("liens nommés rebranchés sur leur page, sommaire relu à l'identique", async () => {
    const make = async () => {
      const d = await PDFDocument.create();
      const pages = [d.addPage(), d.addPage()];
      const c = d.context;
      const link = c.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 9, 9], Dest: PDFString.of("fin") });
      pages[0]!.node.addAnnot(c.register(link));
      const names = c.obj({ Names: [PDFString.of("fin"), c.obj([pages[1]!.ref, "XYZ", 0, 700, null])] });
      d.catalog.set(PDFName.of("Names"), c.obj({ Dests: names }));
      return { d, link };
    };
    const { d, link } = await make();
    const guide = readGuide(d);
    expect(guide.names.get("fin")).toEqual({ page: 2, view: ["XYZ", 0, 700, null] });
    applyGuide(d, [{ guide: { ...guide, marks: [mark("Été", 2, [mark("Sous", 1)])] }, pages: [1, 2], title: "Doc" }]);
    expect(link.toString()).toContain(d.getPage(1).ref.toString());
    const again = readGuide(await PDFDocument.load(await d.save()));
    expect(again.names.size).toBe(0);
    expect(again.marks).toMatchObject([
      { title: "Doc", to: { page: 1 }, kids: [{ title: "Été", to: { page: 2 }, kids: [{ title: "Sous" }] }] },
    ]);
  });

  it("sommaire qui tourne en rond : lu une fois, sans blocage", async () => {
    const d = await PDFDocument.create();
    const page = d.addPage();
    const c = d.context;
    const a = c.nextRef();
    c.assign(a, c.obj({ Title: PDFString.of("Boucle"), Next: a, First: a, Dest: c.obj([page.ref, "Fit"]) }));
    d.catalog.set(PDFName.of("Outlines"), c.obj({ First: a }));
    expect(readGuide(d).marks).toHaveLength(1);
  });
});

const book = (sheet: string, extra: Record<string, string> = {}, workbook = "") =>
  zipSync(
    Object.fromEntries(
      Object.entries({
        "xl/workbook.xml": `<workbook><sheets><sheet name="Ventes d'été" sheetId="1" r:id="rId1"/></sheets>${workbook}<calcPr/></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        "xl/worksheets/sheet1.xml": sheet,
        ...extra,
      }).map(([k, v]) => [k, strToU8(v)]),
    ),
  );
const cells = (n: number, row: number, style: number) =>
  `<row r="${row}">${Array.from({ length: n }, (_, i) => `<c r="${String.fromCharCode(65 + i)}${row}" s="${style}" t="s"><v>0</v></c>`).join("")}</row>`;
const sheetOf = (n: number, after = "", before = "") =>
  `<worksheet>${before}<sheetData>${cells(n, 1, 1)}${cells(n, 2, 0)}</sheetData>${after}</worksheet>`;
const read = (b: Uint8Array, path: string) => strFromU8(unzipSync(b)[path]!);
const SHEET = "xl/worksheets/sheet1.xml";

describe("Feuilles Excel trop larges", () => {
  it("largeurs et colonnes", () => {
    expect([columnNumber("A1"), columnNumber("Z9"), columnNumber("AB12")]).toEqual([1, 26, 28]);
    const xml = `<sheetFormatPr defaultColWidth="10"/><cols><col min="1" max="1" width="30"/><col min="2" max="3" width="9" hidden="1"/></cols>`;
    expect(sheetWidth(xml, 4)).toBeCloseTo((30 + 10) * 5.25);
    expect(fitFor(400)).toBeNull();
    expect(fitFor(550)).toEqual({ landscape: false, across: 1 });
    expect(fitFor(1000)).toEqual({ landscape: true, across: 1 });
    expect(fitFor(2000)).toEqual({ landscape: true, across: 2 });
  });

  it("feuille large : paysage, une page de large, titres répétés, marges avant le réglage", async () => {
    const fit = (await fitSheets(book(sheetOf(14, `<pageMargins left="1"/><tableParts count="0"/>`))))!;
    expect(fit.fitted).toBe(1);
    const xml = read(fit.bytes, SHEET);
    expect(xml).toMatch(/^<worksheet><sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
    expect(xml).toMatch(/<pageMargins left="1"\/><pageSetup [^>]*landscape[^>]*fitToHeight="0"\/><tableParts/);
    expect(read(fit.bytes, "xl/workbook.xml")).toContain(
      `</sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'Ventes d''été'!$1:$1</definedName></definedNames><calcPr/>`,
    );
  });

  it("réglages de l'auteur respectés, petite feuille intacte", async () => {
    expect(hasPrintSetup(`<pageSetup orientation="landscape"/>`)).toBe(true);
    expect(hasPrintSetup(`<pageSetup paperSize="9" scale="60"/>`)).toBe(true);
    expect(hasPrintSetup(`<pageSetup paperSize="9" scale="100" orientation="portrait"/>`)).toBe(false);
    expect(
      await fitSheets(book(`<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`)),
    ).toBeNull();
    const own = await fitSheets(book(sheetOf(14, `<pageSetup scale="60"/>`)));
    expect(own!.fitted).toBe(0);
    expect(read(own!.bytes, SHEET)).toContain(`scale="60"`);
    expect(await fitSheets(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("graphique posé à droite des cellules compté dans la largeur", async () => {
    const anchor = `<oneCellAnchor><from><col>3</col><colOff>0</colOff><row>0</row></from><ext cx="7920000" cy="1"/></oneCellAnchor>`;
    const files = {
      "xl/worksheets/_rels/sheet1.xml.rels": `<Relationship Id="d" Type="x/drawing" Target="../drawings/drawing1.xml"/>`,
      "xl/drawings/drawing1.xml": `<wsDr>${anchor}</wsDr>`,
    };
    expect((await fitSheets(book(sheetOf(3), files)))!.fitted).toBe(1);
    expect((await fitSheets(book(sheetOf(3))))!.fitted).toBe(0);
  });
});

/** Page unie de `paper`, avec un rectangle d'encre de `x0` à `x1`. */
function page(paper: number[], ink: number[], bars: [number, number][]): Raster {
  const [width, height] = [200, 60];
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = y >= 20 && y < 40 && bars.some(([a, b]) => x >= a && x < b);
      data.set(inside ? ink : paper, (y * width + x) * 3);
    }
  return { width, height, per: 3, data };
}
const box = { x0: 50, y0: 20, x1: 120, y1: 40 };

describe("Texte d'un scan : couleur, graisse, effacement", () => {
  it("noir grisé rendu noir, couleur gardée, blanc sur foncé, épaisseur des traits", () => {
    const bars: [number, number][] = [
      [50, 54],
      [70, 74],
      [116, 120],
    ];
    expect(inkOf(page([245, 245, 245], [60, 60, 60], bars), 1, box)).toMatchObject({ color: "000000", stem: 4 });
    expect(inkOf(page([245, 245, 245], [24, 56, 128], bars), 1, box)?.color).toBe("183880");
    expect(inkOf(page([25, 50, 120], [240, 240, 240], bars), 1, box)).toMatchObject({
      color: "ffffff",
      paper: [25, 50, 120],
    });
    expect(inkOf(page([245, 245, 245], [240, 240, 240], bars), 1, box)).toBeNull();
  });

  it("mot effacé avec la couleur de son fond, le reste intact", () => {
    const p = page(
      [200, 210, 240],
      [0, 0, 0],
      [
        [50, 60],
        [150, 160],
      ],
    );
    eraseWords(p, 1, [box]);
    const at = (x: number) => [...p.data.subarray((30 * 200 + x) * 3, (30 * 200 + x) * 3 + 3)];
    expect(at(55)).toEqual([200, 210, 240]);
    expect(at(155)).toEqual([0, 0, 0]);
  });

  it("papier grisé blanchi, fond coloré gardé", () => {
    const [gray, blue] = [page([240, 240, 238], [0, 0, 0], []), page([120, 160, 230], [0, 0, 0], [])];
    whiten(gray);
    whiten(blue);
    expect([...gray.data.subarray(0, 3)]).toEqual([255, 255, 255]);
    expect([...blue.data.subarray(0, 3)]).toEqual([120, 160, 230]);
  });

  it("colonnes d'une ligne séparées", () => {
    const style = { font: "Arial", bold: false, italic: false, size: 10, color: "000000" };
    const zone = (x0: number, x1: number) => ({ x0, x1, y0: 0, y1: 10, style });
    const w = (text: string, x0: number, x1: number) => ({ text, x0, x1, y0: 0, y1: 10 });
    const line = [w("Sauce", 0, 20), w("soja", 22, 40), w("3,10", 100, 120)];
    expect(pieces(line, [zone(0, 40), zone(100, 120)]).map((p) => p.text)).toEqual(["Sauce soja", "3,10"]);
  });
});

it("définition affichée d'une image : la plus basse de ses poses, masques ignorés", () => {
  const list = [
    "page   num  type   width height color comp bpc  enc interp  object ID x-ppi y-ppi size ratio",
    "-----",
    "   1     0 image    3000  2000  rgb     3   8  jpeg   no        20  0   480   470 1902K  11%",
    "   2     1 image    3000  2000  rgb     3   8  jpeg   no        20  0   300   310 1902K  11%",
    "   2     2 smask    3000  2000  gray    1   8  image  no        21  0   300   310 19K  11%",
  ].join("\n");
  expect([...shownPpi(list)]).toEqual([[20, 300]]);
});
