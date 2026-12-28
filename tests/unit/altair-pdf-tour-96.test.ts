import { PDFDict, PDFDocument, PDFName, type PDFRef } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pageContentBytes } from "@/lib/pdf-engine/page-objects";
import { drawnNotes, unfoldBlocks } from "@/lib/pdf-engine/text-blocks";

// Chantier 20, tour 96 : texte rangé dans un bloc de la page, texte dessiné au-dessus d'elle.
const N = PDFName.of;
const everywhere = [{ x: 0, y: 0, w: 1, h: 1 }];

async function blank(content: string, xobjects: (d: PDFDocument) => Record<string, PDFRef>) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 100]);
  const c = doc.context;
  page.node.set(N("Resources"), c.obj({ Font: { F1: { BaseFont: "Page" } }, XObject: xobjects(doc) }));
  page.node.set(N("Contents"), c.register(c.stream(content)));
  const read = () => Buffer.from(pageContentBytes(page)).toString("latin1").replace(/\s+/g, " ").trim();
  return { page, read };
}
const form = (d: PDFDocument, content: string, more: object = {}) =>
  d.context.register(
    d.context.stream(content, {
      Subtype: "Form",
      BBox: [0, 0, 100, 50],
      Resources: { Font: { F1: { BaseFont: "Bloc" } } },
      ...more,
    }),
  );
const TEXT = "BT /F1 12 Tf 5 5 Td (Prix) Tj ET";

describe("bloc de texte déplié dans la page", () => {
  it("garde son repère, son cadre et sa police, même collé à ce qui l'entoure", async () => {
    const { page, read } = await blank("q/B1 Do Q", (d) => ({ B1: form(d, TEXT, { Matrix: [1, 0, 0, 1, 10, 20] }) }));
    expect(unfoldBlocks(page, everywhere)).toBe(1);
    const fonts = page.node.Resources()!.lookup(N("Font"), PDFDict);
    const name = /BT (\/\S+) 12 Tf/.exec(read())![1]!;
    expect(read()).toMatch(/^q q 1\.0+ 0 0 1\.0+ 10\.0+ 20\.0+ cm 0 0 100 50 re W n BT /);
    expect(fonts.lookup(N(name.slice(1)), PDFDict).get(N("BaseFont"))).toBe(N("Bloc"));
    expect(fonts.lookup(N("F1"), PDFDict).get(N("BaseFont"))).toBe(N("Page"));
  });
  it("un bloc dans un bloc, et une sauvegarde laissée ouverte", async () => {
    const { page, read } = await blank("/B1 Do", (d) => ({
      B1: form(d, "q /In Do", { Resources: { XObject: { In: form(d, TEXT) } } }),
    }));
    expect(unfoldBlocks(page, everywhere)).toBe(2);
    expect(read()).toContain("(Prix) Tj");
    expect(read().match(/\bq\b/g)).toHaveLength(read().match(/\bQ\b/g)!.length);
  });
  it.each([
    ["un calque", TEXT, { OC: { Type: "OCG" } }],
    ["sans texte", "0 0 10 10 re f", {}],
    ["qui referme une sauvegarde de la page", `Q ${TEXT}`, {}],
  ])("laisse tel quel un bloc : %s", async (_, content, more) => {
    const { page, read } = await blank("/B1 Do", (d) => ({ B1: form(d, content, more) }));
    expect(unfoldBlocks(page, everywhere)).toBe(0);
    expect(read()).toBe("/B1 Do");
  });
  it("passages numérotés : dépliés seulement si la page n'a pas les siens", async () => {
    const make = () => blank("/B1 Do", (d) => ({ B1: form(d, `/P <</MCID 0>> BDC ${TEXT} EMC`) }));
    const [plain, tagged] = [await make(), await make()];
    tagged.page.node.set(N("StructParents"), tagged.page.doc.context.obj(0));
    expect(unfoldBlocks(plain.page, everywhere)).toBe(1);
    expect(unfoldBlocks(tagged.page, everywhere)).toBe(0);
  });
  it("laisse tel quel un bloc loin des lignes à réécrire", async () => {
    const { page } = await blank("/B1 Do", (d) => ({ B1: form(d, TEXT) }));
    expect(unfoldBlocks(page, [{ x: 0.7, y: 0, w: 0.2, h: 0.2 }])).toBe(0);
  });
});

describe("texte dessiné au-dessus de la page", () => {
  it.each([
    ["Link", { notes: false, any: false }],
    ["Widget", { notes: false, any: true }],
    ["Stamp", { notes: true, any: true }],
  ])("%s", async (Subtype, said) => {
    const { page } = await blank("", () => ({}));
    page.node.addAnnot(page.doc.context.register(page.doc.context.obj({ Subtype, AP: {} })));
    expect(drawnNotes(page)).toEqual(said);
  });
});
