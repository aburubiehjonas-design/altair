/** Tours 83 et 84 : les liens cliquables traversent les conversions, dans les deux sens. Moteurs réels, documents fictifs. */
import { strFromU8, unzipSync, zipSync, strToU8 } from "fflate";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, type PDFPage } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-83", userId: "u-83" };
const N = PDFName.of;
const SITE = "https://exemple.fr/commande?a=1&b=2";
const MAIL = "mailto:chef@exemple.fr";

function link(page: PDFPage, href: string, Rect: number[]) {
  const c = page.doc.context;
  const annot = c.obj({ Type: "Annot", Subtype: "Link", Rect, Border: [0, 0, 0], A: { S: "URI" } });
  annot.lookup(N("A"), PDFDict).set(N("URI"), PDFString.of(href));
  page.node.addAnnot(c.register(annot));
}

async function source() {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([500, 400]);
  const say = (t: string, x: number, y: number) => page.drawText(t, { x, y, size: 12, font });
  say("Bon de livraison du restaurant fictif, page unique.", 40, 360);
  say("Passer commande ici", 40, 320);
  say("Passer commande par mail", 40, 280);
  link(page, SITE, [38, 316, 38 + font.widthOfTextAtSize("Passer commande ici", 12) + 4, 332]);
  const before = font.widthOfTextAtSize("Passer commande par ", 12);
  link(page, MAIL, [40 + before - 1, 276, 40 + before + 30, 292]);
  link(page, "file:///etc/passwd", [38, 356, 200, 372]);
  // Lien posé sur un endroit sans texte.
  link(page, "https://exemple.fr/logo", [300, 40, 400, 90]);
  return d.save();
}

async function converted(tool: string, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes: await source() }], options);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  const read = (name: string) => strFromU8(files[name] ?? new Uint8Array());
  return { read, notes: r.notes.join(" ") };
}
const idOf = (rels: string, href: string) => {
  const own = rels.split("<Relationship ").find((r) => r.includes(`"${href.replace(/&/g, "&amp;")}"`));
  return /Id="([^"]+)"/.exec(own ?? "")?.[1];
};

it("PowerPoint : l'adresse est sur ses mots, et sur eux seuls", async () => {
  const { read } = await converted("pdf-vers-powerpoint");
  const [xml, rels] = [read("ppt/slides/slide1.xml"), read("ppt/slides/_rels/slide1.xml.rels")];
  const said = (href: string) =>
    xml
      .split("<a:r>")
      .filter((r) => r.includes(`r:id="${idOf(rels, href)}"`))
      .map((r) => /<a:t>([^<]*)/.exec(r)?.[1])
      .join("");
  expect(said(SITE)).toBe("Passer commande ici");
  expect(said(MAIL)).toBe("mail");
  expect(xml).toMatch(new RegExp(`name="Lien \\d+"><a:hlinkClick[^>]*r:id="${idOf(rels, "https://exemple.fr/logo")}"`));
  expect(rels).not.toContain("passwd");
});

it("Excel : la case s'ouvre, le lien sans texte est annoncé", async () => {
  const { read, notes } = await converted("pdf-vers-excel");
  const [xml, rels] = [read("xl/worksheets/sheet1.xml"), read("xl/worksheets/_rels/sheet1.xml.rels")];
  const cell = new RegExp(`<hyperlink ref="([A-Z]+\\d+)" r:id="${idOf(rels, SITE)}"`).exec(xml)?.[1];
  expect(xml.split(`r="${cell}"`)[1]!.split("</c>")[0]).toContain("Passer commande ici");
  expect(idOf(rels, MAIL)).toBeDefined();
  expect(rels).not.toContain("passwd");
  expect(notes).toContain("1 lien cliquable du PDF non repris");
});

it.each([{ rendu: "modifiable" }, { rendu: "identique" }])("Word garde les deux adresses (%o)", async (options) => {
  const { read } = await converted("pdf-vers-word", options);
  const [xml, rels] = [read("word/document.xml"), read("word/_rels/document.xml.rels")];
  for (const [href, words] of [
    [SITE, "Passer commande ici"],
    [MAIL, "mail"],
  ] as const) {
    const own = xml.split("<w:hyperlink").filter((x) => x.includes(`r:id="${idOf(rels, href)}"`));
    const text = own[0]!.split("</w:hyperlink>")[0]!.replace(/<w:t[^>]*>([^<]*)<\/w:t>|<[^>]*>/g, "$1");
    expect(text.slice(text.indexOf(">") + 1).trim()).toBe(words);
  }
  expect(rels).not.toContain("passwd");
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACK = "http://schemas.openxmlformats.org/package/2006";
const KIND = "application/vnd.openxmlformats-officedocument.wordprocessingml";

it("Word en PDF : un lien sans style, comme l'écrit Google Docs, reste cliquable", async () => {
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0"?><Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${KIND}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${KIND}.styles+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0"?><Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<?xml version="1.0"?><Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/hyperlink" Target="https://exemple.fr/" TargetMode="External"/></Relationships>`,
    ),
    "word/styles.xml": strToU8(`<?xml version="1.0"?><w:styles ${W}></w:styles>`),
    "word/document.xml": strToU8(
      `<?xml version="1.0"?><w:document ${W} xmlns:r="${REL}"><w:body><w:p><w:r><w:t xml:space="preserve">Voir </w:t></w:r><w:hyperlink r:id="rId2"><w:r><w:rPr><w:color w:val="1155CC"/><w:u w:val="single"/></w:rPr><w:t>notre site</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`,
    ),
  });
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name: "lettre.docx", bytes }], {});
  const doc = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data);
  const annots = doc.getPage(0).node.lookup(N("Annots"));
  expect(annots instanceof PDFArray && annots.size()).toBe(1);
});
