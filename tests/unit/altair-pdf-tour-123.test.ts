/** Tour 123 : le PDF d'un document Office montre les valeurs enregistrées dans le fichier. Contenus fictifs. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { hasToday, withSavedFields } from "@/lib/pdf-engine/saved-fields";
import { withSavedValues } from "@/lib/pdf-engine/saved-values";

const zip = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([n, x]) => [n, strToU8(x)])));
const SHEET = "xl/worksheets/sheet1.xml";
const sheet = async (cells: string, calc = "") => {
  const out = await withSavedValues(
    zip({ "xl/workbook.xml": `<workbook><calcPr${calc}/></workbook>`, [SHEET]: cells }),
  );
  return out && { xml: strFromU8(unzipSync(out.bytes)[SHEET]!), today: out.today };
};

it("Excel : le résultat remplace la formule", async () => {
  expect(await sheet('<c r="A1"><f t="array" ref="A1">_xlfn.XLOOKUP(1,B1,C1)</f><v>3.4</v></c>')).toEqual({
    xml: '<c r="A1"><v>3.4</v></c>',
    today: false,
  });
  expect((await sheet('<c r="A1" t="str"><f>X("")</f><v></v></c>'))!.xml).toBe('<c r="A1" t="str"><v></v></c>');
  expect((await sheet('<c r="A1"><f>TODAY()+30</f><v>45030</v></c>'))!.today).toBe(true);
});

it("Excel : une formule sans résultat, un lien ou un classeur jamais calculé gardent leur formule", async () => {
  expect(await sheet('<c r="A1"><f>B1*2</f><v></v></c><c r="A2"><f>B1</f></c>')).toBeNull();
  expect(await sheet('<c r="A1" t="str"><f>HYPERLINK("https://exemple.fr","x")</f><v>x</v></c>')).toBeNull();
  const zero = '<c r="A1"><f>B1*2</f><v>0</v></c>';
  expect(await sheet(zero, ' fullCalcOnLoad="1"')).toBeNull();
  expect((await sheet(zero))!.xml).toBe('<c r="A1"><v>0</v></c>');
  expect(await withSavedValues(new Uint8Array([1]))).toBeNull();
});

it("Excel : une formule partagée dont une cellule a encore besoin reste partout", async () => {
  const cells =
    '<c r="A1"><f t="shared" ref="A1:A2" si="0">B1</f><v>1</v></c><c r="A2"><f t="shared" si="0"/></c><c r="A3"><f>B1</f><v>1</v></c>';
  const out = (await sheet(cells))!.xml;
  expect(out).toContain('ref="A1:A2"');
  expect(out).toContain('<c r="A3"><v>1</v></c>');
});

const mark = (kind: string) => `<w:r><w:fldChar w:fldCharType="${kind}"/></w:r>`;
const code = (t: string) => `<w:r><w:instrText xml:space="preserve"> ${t} </w:instrText></w:r>`;
const text = (t: string) => `<w:r><w:t>${t}</w:t></w:r>`;
const field = (c: string, value: string) => mark("begin") + c + mark("separate") + value + mark("end");
const word = async (body: string) => {
  const out = await withSavedFields(zip({ "word/document.xml": body }));
  return out && { xml: strFromU8(unzipSync(out.bytes)["word/document.xml"]!), today: out.today };
};

it("Word : une date, un total et un « SI » deviennent du texte", async () => {
  const date = (await word(field(code('DATE \\@ "dd/MM/yyyy"'), text("03/02/2020"))))!;
  expect(date.today).toBe(true);
  expect(date.xml).not.toMatch(/fldChar|instrText/);
  expect(date.xml).toContain("03/02/2020");
  expect((await word(field(code("=SUM(LEFT)"), text("1 234,50"))))!.xml).not.toContain("SUM");
  const inside = field(code("MERGEFIELD Ville"), text("CACHÉ"));
  const si = (await word(field(code("IF") + inside + code('= "Paris" "oui" "non"'), text("oui"))))!;
  expect(si.xml.replace(/<[^>]*>/g, "")).toBe("oui");
  expect((await word(`<w:fldSimple w:instr=" FILENAME \\p ">${text("a.docx")}</w:fldSimple>`))!.xml).toBe(
    text("a.docx"),
  );
});

it("Word : numéros de page, liens, champs sans valeur ou jamais finis restent des champs", async () => {
  for (const x of [
    field(code("PAGE"), text("1")),
    field(code('HYPERLINK "https://exemple.fr"'), text("lien")),
    field(code("DATE"), ""),
    mark("begin") + code("DATE") + mark("separate") + text("x"),
    text("rien"),
  ])
    expect(await word(x)).toBeNull();
  const page = field(code("PAGE"), text("1")) + field(code("AUTHOR"), text("A"));
  expect((await word(page))!.xml).toBe(
    field(code("PAGE"), text("1")) + "<w:r></w:r>".repeat(3) + text("A") + "<w:r></w:r>",
  );
});

it("PowerPoint : la date devient du texte, le numéro de diapositive non", async () => {
  const fld = (type: string, t: string) => `<a:fld id="{1}" type="${type}"><a:rPr/><a:t>${t}</a:t></a:fld>`;
  const deck = zip({ "ppt/slides/slide1.xml": fld("datetime1", "03/02/2020") + fld("slidenum", "1") });
  const out = (await withSavedFields(deck))!;
  expect(strFromU8(unzipSync(out.bytes)["ppt/slides/slide1.xml"]!)).toBe(
    `<a:r><a:rPr/><a:t>03/02/2020</a:t></a:r>${fld("slidenum", "1")}`,
  );
  expect([await hasToday(deck), await hasToday(new Uint8Array([1]))]).toEqual([true, false]);
});
