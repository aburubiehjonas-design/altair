/** Tour 122 : ce qu'un document Word ou PowerPoint cache, lu dans le fichier. Contenus fictifs. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import {
  hasTrackedChanges,
  mayHide,
  withoutHiddenShapes,
  withoutHiddenText,
  wordComments,
} from "@/lib/pdf-engine/office-hidden";

const zip = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([n, x]) => [n, strToU8(x)])));
const words = (bytes: Uint8Array, part: string) => strFromU8(unzipSync(bytes)[part]!).replace(/<[^>]*>/g, "");
const run = (t: string, props = "") => `<w:r><w:rPr>${props}</w:rPr><w:t>${t}</w:t></w:r>`;
const styles = `<w:styles><w:style w:type="paragraph" w:styleId="N"><w:rPr><w:vanish/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="H"><w:basedOn w:val="N"/></w:style>
  <w:style w:type="paragraph" w:styleId="V"><w:basedOn w:val="N"/><w:rPr><w:vanish w:val="0"/></w:rPr></w:style>
  <w:style w:type="character" w:styleId="C"><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;

const left = async (body: string) => {
  const out = await withoutHiddenText(zip({ "word/document.xml": body, "word/styles.xml": styles }));
  return out && words(out, "word/document.xml");
};
const p = (style: string, inside: string) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${inside}</w:p>`;

it("texte masqué par un style, hérité ou non ; un passage remontré reste", async () => {
  expect(await left(p("N", run("a") + run("b", '<w:vanish w:val="0"/>')) + p("X", run("c")))).toBe("bc");
  expect(await left(p("H", run("a")) + p("V", run("b")))).toBe("b");
  expect(await left(p("X", run("a", '<w:rStyle w:val="C"/>') + run("b")))).toBe("b");
  expect(await left(p("X", run("a")))).toBeNull();
});

it("une ancienne présentation, une marque de paragraphe ou une zone de texte ne cachent rien d'autre", async () => {
  expect(await left(p("X", run("a", "<w:rPrChange><w:rPr><w:vanish/></w:rPr></w:rPrChange>")))).toBeNull();
  expect(await left(`<w:p><w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr>${run("a")}</w:p>`)).toBeNull();
  const box = `<w:r><w:rPr><w:vanish/></w:rPr><w:pict><w:p>${run("a")}${run("b", "<w:vanish/>")}</w:p></w:pict></w:r>`;
  expect(await left(p("X", box))).toBe("a");
});

it("objets masqués d'une présentation et d'un document Word", async () => {
  const shape = (t: string, more = "") =>
    `<p:sp><p:nvSpPr><p:cNvPr id="1" name="x"${more}/></p:nvSpPr><a:t>${t}</a:t></p:sp>`;
  const group = (more: string, inside: string) =>
    `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="2" name="g"${more}/></p:nvGrpSpPr>${inside}</p:grpSp>`;
  const h = ' hidden="1"';
  const slide = `<p:spTree>${shape("a")}${shape("b", h)}${group(h, shape("c") + shape("d", h))}${group("", shape("e", h) + shape("f"))}${shape("g", ' hidden="0"')}</p:spTree>`;
  const deck = await withoutHiddenShapes("pptx", zip({ "ppt/slides/slide1.xml": slide }));
  expect(deck.removed).toBe(3);
  expect(words(deck.bytes, "ppt/slides/slide1.xml")).toBe("afg");
  const drawing = (more: string) => `<w:r><w:drawing><wp:docPr id="1"${more}/><a:t>x</a:t></w:drawing></w:r>`;
  const doc = await withoutHiddenShapes("docx", zip({ "word/document.xml": drawing(h) + drawing("") }));
  expect([doc.removed, words(doc.bytes, "word/document.xml")]).toEqual([1, "x"]);
  const plain = zip({ "word/document.xml": drawing("") });
  expect((await withoutHiddenShapes("docx", plain)).bytes).toBe(plain);
  expect((await withoutHiddenShapes("odt", plain)).removed).toBe(0);
});

it("corrections suivies d'un en-tête, commentaires, anciens formats à relire", () => {
  expect(hasTrackedChanges(zip({ "word/header1.xml": '<w:del w:id="1"></w:del>' }))).toBe(true);
  expect(wordComments(zip({ "word/comments.xml": '<w:comments><w:comment w:id="0"></w:comment></w:comments>' }))).toBe(
    1,
  );
  expect(wordComments(zip({ "word/document.xml": "" }))).toBe(0);
  const rtf = (t: string) => mayHide("rtf", strToU8(t));
  expect([rtf("{\\rtf1\\v caché}"), rtf("{\\rtf1\\viewkind1 a}")]).toEqual([true, false]);
  expect(mayHide("odt", zip({ "content.xml": '<style text:display="none"/>' }))).toBe(true);
  expect(mayHide("odt", zip({ "content.xml": "<text/>" }))).toBe(false);
  expect([mayHide("doc", strToU8("")), mayHide("txt", strToU8(""))]).toEqual([true, false]);
});
