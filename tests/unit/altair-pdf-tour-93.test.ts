/** Tours 93 et 94 : balises et ombres autour d'un texte corrigé. */
import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { cutText, marksAround, pageContentBytes, pushText } from "@/lib/pdf-engine/page-objects";

describe("passages balisés autour d'un texte retiré", () => {
  it("donne leurs numéros et leur retire le texte de remplacement, sans toucher aux autres", () => {
    const page =
      "/P <</MCID 3>> BDC /Span <</ActualText (a b)>> BDC (un) Tj EMC EMC /P /MC0 BDC (deux) Tj EMC /P <</MCID 9 /Alt (c)>> BDC (trois) Tj EMC";
    const at = (t: string) => ({ start: page.indexOf(`(${t})`) });
    const r = marksAround(Buffer.from(page), [at("un"), at("deux")]);
    expect([...r.ids]).toEqual([3]);
    expect([...r.names]).toEqual(["MC0"]);
    expect(r.tags.map((t) => t.text.trim())).toEqual(["/Span BMC"]);
    expect(marksAround(Buffer.from(page), [at("trois")]).tags[0]!.text.trim()).toBe("/P <</MCID 9>> BDC");
  });
});

describe("ombre d'un texte, rangée en image par PowerPoint", () => {
  /** « Plat du jour   12 € » et son ombre ; `edge` : ce dont l'ombre dépasse à gauche. */
  async function menu({ edge = 8, mask = true } = {}) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    await doc.flush();
    page.node.setFontDictionary(PDFName.of("F1"), font.ref);
    const gray = {
      Type: "XObject",
      Subtype: "Image",
      Width: 200,
      Height: 50,
      BitsPerComponent: 8,
      ColorSpace: "DeviceGray",
    };
    const c = doc.context;
    const shape = c.register(
      c.flateStream(
        new Uint8Array(10_000).map((_, i) => (i * 7919) % 251),
        gray,
      ),
    );
    const shadow = c.register(c.flateStream(new Uint8Array(10_000), { ...gray, ...(mask ? { SMask: shape } : {}) }));
    page.node.setXObject(PDFName.of("Ombre"), shadow);
    page.node.set(
      PDFName.of("Contents"),
      c.register(
        c.stream(
          `q ${edge + 130} 0 0 30 ${100 - edge} 190 cm /Ombre Do Q BT /F1 14 Tf 100 200 Td [(Plat du jour) -2000 (12 E)] TJ ET`,
        ),
      ),
    );
    return page;
  }
  const said = (page: Awaited<ReturnType<typeof menu>>) => Buffer.from(pageContentBytes(page)).toString("latin1");
  const box = (x: number, w: number) => ({ x: x / 400, y: 0.44, w: w / 400, h: 0.1 });

  it("part avec le texte, et quitte le fichier", async () => {
    const page = await menu();
    cutText(page, [box(95, 150)]);
    expect(said(page)).not.toContain("/Ombre");
    expect(String(page.node.Resources())).not.toContain("Ombre");
  });

  it("reste sous le prix quand seul le nom du plat change", async () => {
    const page = await menu();
    cutText(page, [box(95, 85)]);
    const [, from, width] = /q 1 0 0 1 0\.000000 0 cm ([\d.]+) 0 ([\d.]+) 1 re W n \/Ombre Do Q/
      .exec(said(page))!
      .map(Number);
    expect(from).toBeGreaterThan(0.65);
    expect(from! + width!).toBeCloseTo(1, 5);
  });

  it("suit le texte poussé", async () => {
    const page = await menu();
    pushText(page, [{ ...box(95, 150), dx: 13.8 }]);
    expect(said(page)).toContain("q 1 0 0 1 0.100000 0 cm 0.000000 0 1.000000 1 re W n /Ombre Do Q");
  });

  it("ne touche ni à une vraie image, ni à un dessin plus large que le texte", async () => {
    for (const other of [await menu({ mask: false }), await menu({ edge: 60 })]) {
      cutText(other, [box(95, 150)]);
      expect(said(other)).toContain("cm /Ombre Do");
    }
  });
});
