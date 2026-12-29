import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { widenColumns } from "@/lib/pdf-engine/column-widths";
import { plainXml } from "@/lib/pdf-engine/parse";
import { sheetChecks, toUtf8 } from "@/lib/pdf-engine/office";
import { withoutHiddenText } from "@/lib/pdf-engine/office-hidden";

const book = (sheet: string) =>
  zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="worksheets/s.xml"/></Relationships>',
    ),
    "xl/sharedStrings.xml": strToU8("<sst><si><t>Fournisseur du marché</t></si><si><t>Prix</t></si></sst>"),
    "xl/styles.xml": strToU8(
      '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="4"/><xf numFmtId="0"><alignment wrapText="1"/></xf></cellXfs></styleSheet>',
    ),
    "xl/worksheets/s.xml": strToU8(`<worksheet>${sheet}</worksheet>`),
  });
const cols = async (sheet: string, chars = 14) => {
  const out = await widenColumns(book(sheet), chars);
  const xml = out && strFromU8(unzipSync(out)["xl/worksheets/s.xml"]!);
  return xml && [...xml.matchAll(/<col [^>]*>/g)].map((m) => m[0]);
};
const row = (a: string, b: string) => `<sheetData><row r="1">${a}${b}</row></sheetData>`;
const name = '<c r="A1" t="s"><v>0</v></c>';
const price = '<c r="B1" s="1"><v>1200.5</v></c>';

it("élargit la colonne d'un texte coupé par sa voisine, et celle d'un montant", async () => {
  expect(await cols(row(name, price))).toEqual([
    '<col min="1" max="1" width="27" customWidth="1"/>',
    '<col min="2" max="2" width="14" customWidth="1"/>',
  ]);
});

it("laisse un texte qui a la place de déborder, un texte à la ligne, une colonne masquée ou déjà large", async () => {
  expect(await cols(row(name, ""))).toBeNull();
  expect(await cols(row(name.replace("<c ", '<c s="2" '), price), 5)).toBeNull();
  expect(await cols(`<cols><col min="1" max="2" width="2" hidden="1"/></cols>${row(name, price)}`)).toBeNull();
  expect(await cols(`<cols><col min="1" max="9" width="40"/></cols>${row(name, price)}`)).toBeNull();
});

it("coupe une plage de colonnes sans perdre son style", async () => {
  expect(await cols(`<cols><col min="1" max="4" width="3" style="7"/></cols>${row("", price)}`)).toEqual([
    '<col min="1" max="1" width="3" style="7"/>',
    '<col min="2" max="2" style="7" width="14" customWidth="1"/>',
    '<col min="3" max="4" width="3" style="7"/>',
  ]);
});

it("fichier illisible : rien à changer", async () => expect(await widenColumns(new Uint8Array([1, 2]), 14)).toBeNull());

it("un tableau aux colonnes étroites sort avec un avertissement, une vraie perte reste un échec", async () => {
  const words = Array.from({ length: 10 }, (_, i) => `mot${"abcdefghij"[i]}`);
  const some = await sheetChecks(words.join(" "), words.slice(0, 7).join(" "));
  expect(some.map((c) => c.status)).not.toContain("echec");
  expect(some.at(-1)!.detail).toContain("du texte est coupé");
  expect((await sheetChecks("Total 12", "Total ### 12")).at(-1)!.detail).toContain("###");
  expect((await sheetChecks(words.join(" "), "mota")).map((c) => c.status)).toContain("echec");
  expect((await sheetChecks("Total 12", "Total 12")).every((c) => c.status === "ok")).toBe(true);
});

it("texte dont les lignes finissent par un seul retour chariot", () => {
  const out = toUtf8("caisse.txt", new TextEncoder().encode("un\rdeux\r"));
  expect(new TextDecoder().decode(out!)).toBe("un\ndeux\n");
});

it("texte masqué d'un document Word : retiré du texte à comparer, et lui seul", async () => {
  const word = (body: string) => zipSync({ "word/document.xml": strToU8(`<w:document>${body}</w:document>`) });
  const run = (t: string, props = "") => `<w:r><w:rPr>${props}</w:rPr><w:t>${t}</w:t></w:r>`;
  const left = async (body: string) => {
    const out = await withoutHiddenText(word(body));
    return out && strFromU8(unzipSync(out)["word/document.xml"]!).replace(/<[^>]*>/g, "");
  };
  expect(await left(run("Prix") + run("marge", "<w:vanish/>") + run("TTC", '<w:vanish w:val="0"/>'))).toBe("PrixTTC");
  expect(await left(run("Prix"))).toBeNull();
  expect(await withoutHiddenText(new Uint8Array([1, 2]))).toBeNull();
});

it("texte de Poppler : codes lus une seule fois", () => {
  expect(plainXml("<b>d&apos;Or</b> &#39;A&#x27; &amp;apos; R&amp;D &inconnu;")).toBe("d'Or 'A' &apos; R&D &inconnu;");
});
