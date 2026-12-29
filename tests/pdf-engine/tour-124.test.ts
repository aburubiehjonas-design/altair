/** Tour 124 : un modèle Excel rempli par un autre logiciel sort avec des totaux à jour. Classeur fictif. */
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-124", userId: "u" };
const types = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pack = "http://schemas.openxmlformats.org/package/2006";
const xml = (s: string) => strToU8(`<?xml version="1.0" encoding="UTF-8"?>${s}`);

it("total périmé refait, y compris un total qui en dépend", async () => {
  const book = zipSync({
    "[Content_Types].xml": xml(
      `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${types}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}.worksheet+xml"/></Types>`,
    ),
    "_rels/.rels": xml(
      `<Relationships xmlns="${pack}/relationships"><Relationship Id="r1" Type="${rels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/_rels/workbook.xml.rels": xml(
      `<Relationships xmlns="${pack}/relationships"><Relationship Id="r1" Type="${rels}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": xml(
      `<workbook ${main} xmlns:r="${rels}"><sheets><sheet name="Devis" sheetId="1" r:id="r1"/></sheets><calcPr fullCalcOnLoad="1"/></workbook>`,
    ),
    "xl/worksheets/sheet1.xml": xml(
      `<worksheet ${main}><sheetData><row r="1"><c r="A1"><v>100</v></c><c r="B1"><v>50</v></c><c r="C1"><f>A1+B1</f><v>999</v></c><c r="D1"><f>C1*2</f><v>1998</v></c></row></sheetData></worksheet>`,
    ),
  });
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name: "devis.xlsx", bytes: book }], {});
  const pdf = { name: "a.pdf", bytes: (await readResult(owner, r.token!, 0))!.data };
  const text = (await renderPage(pdf, 1)).lines.map((l) => l.text).join(" ");
  expect(text).toContain("150");
  expect(text).toContain("300");
  expect(text).not.toMatch(/999|1998/);
});
