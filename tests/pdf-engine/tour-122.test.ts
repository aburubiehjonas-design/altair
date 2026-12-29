/** Tour 122 : « Office en PDF » n'imprime pas ce que le fichier cache, et le dit. Documents fictifs. */
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-122", userId: "u" };
const type = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const main = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** Document Word : un paragraphe d'un style masqué, un en-tête corrigé. */
const word = zipSync({
  "[Content_Types].xml": strToU8(
    `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}.styles+xml"/><Override PartName="/word/header1.xml" ContentType="${type}.header+xml"/></Types>`,
  ),
  "_rels/.rels": strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rels}/officeDocument" Target="word/document.xml"/></Relationships>`,
  ),
  "word/_rels/document.xml.rels": strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rels}/styles" Target="styles.xml"/><Relationship Id="r2" Type="${rels}/header" Target="header1.xml"/></Relationships>`,
  ),
  "word/styles.xml": strToU8(
    `<?xml version="1.0"?><w:styles ${main}><w:style w:type="paragraph" w:styleId="Interne"><w:name w:val="Interne"/><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`,
  ),
  "word/header1.xml": strToU8(
    `<?xml version="1.0"?><w:hdr ${main}><w:p><w:del w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:delText>Ancien nom</w:delText></w:r></w:del><w:r><w:t>Nouveau nom</w:t></w:r></w:p></w:hdr>`,
  ),
  "word/document.xml": strToU8(
    `<?xml version="1.0"?><w:document ${main} xmlns:r="${rels}"><w:body><w:p><w:r><w:t>Devis fictif</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Interne"/></w:pPr><w:r><w:t>Marge interne trente pour cent</w:t></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="r2"/></w:sectPr></w:body></w:document>`,
  ),
});

const rtf = strToU8("{\\rtf1\\ansi Devis fictif\\par {\\v Marge interne trente pour cent}\\par}");

it.each([
  ["devis.docx", word],
  ["devis.rtf", rtf],
])("%s : texte masqué absent du PDF, et dit", async (name, bytes) => {
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name, bytes }], {});
  expect(r.rejected ?? []).toEqual([]);
  const pdf = { name: "devis.pdf", bytes: (await readResult(owner, r.token!, 0))!.data };
  const text = (await renderPage(pdf, 1)).lines.map((l) => l.text).join(" ");
  expect(text).toContain("Devis fictif");
  expect(text).not.toContain("Marge");
  expect(r.notes.join(" ")).toContain("texte masqué");
  if (name.endsWith("docx")) expect(r.notes.join(" ")).toContain("corrections suivies");
});
