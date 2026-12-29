/** Tour 123 : « Office en PDF » montre les valeurs enregistrées, jamais un nouveau calcul. Documents fictifs. */
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-123", userId: "u" };
const types = "application/vnd.openxmlformats-officedocument";
const rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const xml = (s: string) => strToU8(`<?xml version="1.0" encoding="UTF-8"?>${s}`);

/** Document Office de deux ou trois parties : la première est la principale. */
function office(parts: [path: string, type: string, body: string][]): Uint8Array {
  const [main, ...others] = parts;
  const [folder, file] = main![0].split("/");
  const link = (type: string, target: string, i: number) =>
    `<Relationship Id="r${i}" Type="${rels}/${type}" Target="${target}"/>`;
  const list = (inside: string) =>
    xml(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`,
    );
  return zipSync({
    "[Content_Types].xml": xml(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${parts
        .map(([p, t]) => `<Override PartName="/${p}" ContentType="${types}.${t}+xml"/>`)
        .join("")}</Types>`,
    ),
    "_rels/.rels": list(link("officeDocument", main![0], 1)),
    [`${folder}/_rels/${file}.rels`]: list(
      others.map(([p], i) => link("worksheet", p.slice(folder!.length + 1), i + 1)).join(""),
    ),
    ...Object.fromEntries(parts.map(([p, , body]) => [p, xml(body)])),
  });
}

async function converted(name: string, bytes: Uint8Array) {
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name, bytes }], {});
  expect(r.rejected ?? []).toEqual([]);
  const pdf = { name: "a.pdf", bytes: (await readResult(owner, r.token!, 0))!.data };
  return {
    text: (await renderPage(pdf, 1)).lines.map((l) => l.text).join(" "),
    notes: r.notes.join(" "),
  };
}

it("Excel : le montant d'une formule récente reste un montant", async () => {
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const book = office([
    [
      "xl/workbook.xml",
      "spreadsheetml.sheet.main",
      `<workbook ${main} xmlns:r="${rels}"><sheets><sheet name="Prix" sheetId="1" r:id="r1"/></sheets></workbook>`,
    ],
    [
      "xl/worksheets/sheet1.xml",
      "spreadsheetml.worksheet",
      `<worksheet ${main}><sheetData><row r="1"><c r="A1" t="str"><v>Ail</v></c><c r="B1"><v>347</v></c></row><row r="2"><c r="B2"><f t="array" ref="B2">_xlfn.XLOOKUP("Ail",A1:A1,B1:B1)</f><v>347</v></c></row><row r="3"><c r="B3"><f>B1*2</f><v>694</v></c></row></sheetData></worksheet>`,
    ],
  ]);
  const { text } = await converted("prix.xlsx", book);
  expect(text.match(/347/g)).toHaveLength(2);
  expect(text).toContain("694");
  expect(text).not.toContain("#");
});

it("Word : la date d'un devis et un total de tableau ne changent pas", async () => {
  const field = (code: string, value: string) =>
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${value}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const doc = office([
    [
      "word/document.xml",
      "wordprocessingml.document.main",
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">Devis fictif du </w:t></w:r>${field("DATE \\@ &quot;dd/MM/yyyy&quot;", "03/02/2020")}</w:p><w:p><w:r><w:t xml:space="preserve">Total </w:t></w:r>${field("=2*3", "1234,50")}</w:p></w:body></w:document>`,
    ],
  ]);
  const { text, notes } = await converted("devis.docx", doc);
  expect(text).toContain("03/02/2020");
  expect(text).toContain("1234,50");
  expect(notes).toContain("date automatique");
});
