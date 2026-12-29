import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { hasTrackedChanges } from "@/lib/pdf-engine/office-hidden";
import { printedOnly } from "@/lib/pdf-engine/printed-cells";

const book = (sheet: string, names = "", state = "") =>
  zipSync({
    "xl/workbook.xml": strToU8(
      `<workbook><sheets><sheet name="L&apos;été" sheetId="1"${state} r:id="r1"/></sheets>${names}</workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships><Relationship Id="r1" Type="x/worksheet" Target="worksheets/s.xml"/></Relationships>`,
    ),
    "xl/worksheets/s.xml": strToU8(`<worksheet>${sheet}</worksheet>`),
  });
const row = (n: number, extra = "") =>
  `<row r="${n}"${extra}>${["A", "B", "C"].map((c) => `<c r="${c}${n}"><f>X</f><v>${c}${n}</v></c>`).join("")}</row>`;
const rows = `<sheetData>${row(1)}${row(2)}</sheetData>`;
const left = async (b: Uint8Array) =>
  [...strFromU8(unzipSync((await printedOnly(b))!.bytes)["xl/worksheets/s.xml"]!).matchAll(/<v>(\w+)</g)].map(
    (m) => m[1],
  );

it("tout s'imprime : rien à changer", async () => {
  expect(await printedOnly(book(rows))).toBeNull();
  expect(await printedOnly(new Uint8Array([1, 2]))).toBeNull();
});

it("ligne, colonne, feuille masquées et zone d'impression : retirées de la comparaison, formules figées", async () => {
  const hidden = book(`<sheetData>${row(1)}${row(2, ' hidden="1"')}</sheetData>`);
  expect(await left(hidden)).toEqual(["A1", "B1", "C1"]);
  expect(strFromU8(unzipSync((await printedOnly(hidden))!.bytes)["xl/worksheets/s.xml"]!)).not.toContain("<f>");
  expect(await left(book(`<cols><col min="2" max="3" hidden="true"/></cols>${rows}`))).toEqual(["A1", "A2"]);
  const area = (ref: string) =>
    `<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">${ref}</definedName></definedNames>`;
  expect(await left(book(rows, area("'L''été'!$B$1:$C$1")))).toEqual(["B1", "C1"]);
  expect(await left(book(rows, area("Prix!$A:$A,Prix!$C$2")))).toEqual(["A1", "A2", "C2"]);
  const sheet = await printedOnly(book(rows, "", ' state="hidden"'));
  expect(sheet).toMatchObject({ sheets: ["L'été"], cells: false });
});

it("corrections suivies de Word reconnues", () => {
  const word = (xml: string) => zipSync({ "word/document.xml": strToU8(xml) });
  expect(hasTrackedChanges(word('<w:p><w:del w:id="1"><w:delText>a</w:delText></w:del></w:p>'))).toBe(true);
  expect(hasTrackedChanges(word("<w:p><w:delete/><w:insideH/></w:p>"))).toBe(false);
  expect(hasTrackedChanges(new Uint8Array([1]))).toBe(false);
});
