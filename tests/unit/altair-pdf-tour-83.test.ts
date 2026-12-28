import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { cellLinks, linkedWords } from "@/lib/pdf-engine/page-links";
import { linkedSlide } from "@/lib/pdf-engine/slide-links";
import { styledLinks, withLinkStyle } from "@/lib/pdf-engine/word-links";
import { xlsxBook } from "@/lib/reports/xlsx";
import { strFromU8, unzipSync } from "fflate";

const word = (text: string, x0: number, y0: number, wide = 30) => ({ text, x0, y0, x1: x0 + wide, y1: y0 + 10 });
const over = (w: ReturnType<typeof word>, href: string) => ({
  x0: w.x0 - 1,
  y0: w.y0 - 1,
  x1: w.x1 + 1,
  y1: w.y1 + 1,
  href,
});

describe("liens d'une feuille", () => {
  const [a, b, c] = [word("Voir", 10, 10), word("Voir", 10, 30), word("Prix", 60, 30)];

  it("retrouve la bonne ligne d'un mot répété, par son rang", () => {
    const rows = [["Voir"], ["Voir", "Prix"]];
    const { found, lost } = cellLinks(rows, [c, b, a], [over(b, "https://b.fr"), over(c, "https://c.fr")]);
    expect(found.has(rows[0]!)).toBe(false);
    expect([...found.get(rows[1]!)!]).toEqual([
      [0, "https://b.fr"],
      [1, "https://c.fr"],
    ]);
    expect(lost).toBe(0);
  });

  it("ne choisit aucune case quand les comptes ne concordent pas", () => {
    expect(cellLinks([["Voir"], ["Voir"], ["Voir"]], [a, b], [over(a, "https://a.fr")])).toMatchObject({ lost: 1 });
  });

  it("garde le premier lien d'une case et compte l'autre", () => {
    const rows = [["Voir Prix"]];
    const seen = cellLinks(rows, [b, c], [over(b, "https://b.fr"), over(c, "https://c.fr")]);
    expect([...seen.found.get(rows[0]!)!]).toEqual([[0, "https://b.fr"]]);
    expect(seen.lost).toBe(1);
  });

  it("deux liens l'un sur l'autre : le premier reste", () => {
    expect(linkedWords([over(a, "https://1.fr"), over(a, "https://2.fr")], [a, b]).get(a)).toBe("https://1.fr");
  });

  it("est écrit dans le classeur, adresse protégée", async () => {
    const links = new Map([[0, new Map([[1, 'https://a.fr/?x="1"&y=2']])]]);
    const files = unzipSync(await xlsxBook([{ name: "A", rows: [[null, { text: "ici" }]], links }]));
    expect(strFromU8(files["xl/worksheets/sheet1.xml"]!)).toContain('<hyperlink ref="B1" r:id="rId1"/>');
    expect(strFromU8(files["xl/worksheets/_rels/sheet1.xml.rels"]!)).toContain("x=&quot;1&quot;&amp;y=2");
  });
});

describe("liens d'une diapositive", () => {
  const E = 12_700;
  const at = (x: number, y: number, w: number, h: number) =>
    `<a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${h * E}"/>`;
  const run = (t: string) => `<a:r><a:rPr sz="1000"><a:latin typeface="Arial"/></a:rPr><a:t>${t}</a:t></a:r>`;
  const slide = (inside: string) => `<p:spTree>${inside}</p:spTree>`;
  const go = (xml: string, links: Parameters<typeof linkedSlide>[1], words: ReturnType<typeof word>[]) =>
    parMorceaux(linkedSlide(xml, links, words, () => "lien1"));

  it("coupe le texte autour du mot, dans une case de tableau aussi", async () => {
    const table = `<p:graphicFrame><p:xfrm>${at(0, 0, 100, 40)}</p:xfrm><a:tbl><a:tblGrid><a:gridCol w="${50 * E}"/><a:gridCol w="${50 * E}"/></a:tblGrid><a:tr h="${20 * E}"><a:tc>${run("Voir ici")}</a:tc><a:tc>${run("ici")}</a:tc></a:tr><a:tr h="${20 * E}"><a:tc>${run("ici")}</a:tc><a:tc>${run("b")}</a:tc></a:tr></a:tbl></p:graphicFrame>`;
    const target = word("ici", 55, 5, 20);
    const out = await go(slide(table), [over(target, "https://a.fr")], [word("ici", 25, 5, 20), target]);
    expect(out.split("hlinkClick ").length - 1).toBe(1);
    expect(out).toMatch(/Voir ici<\/a:t><\/a:r><\/a:tc><a:tc><a:r><a:rPr sz="1000"><a:latin[^>]*\/><a:hlinkClick /);
  });

  it("met sur l'image l'adresse qui la couvre", async () => {
    const picture = `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Logo"/></p:nvPicPr><p:spPr><a:xfrm>${at(10, 10, 40, 40)}</a:xfrm></p:spPr></p:pic>`;
    const out = await go(slide(picture), [{ x0: 10, y0: 10, x1: 50, y1: 50, href: "https://a.fr" }], []);
    expect(out).toContain('name="Logo"><a:hlinkClick ');
    expect(out).not.toContain('name="Lien');
  });
});

describe("liens d'un Word", () => {
  const S = '<w:rStyle w:val="AltairLien"/>';
  it("donne un style vide à ceux qui n'en ont pas, et à eux seuls", async () => {
    const xml =
      '<w:p><w:r><w:t>a</w:t></w:r><w:hyperlink r:id="x"><w:r><w:t>b</w:t></w:r><w:r><w:rPr><w:u/></w:rPr><w:t>c</w:t></w:r><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>d</w:t></w:r></w:hyperlink><w:r><w:t>e</w:t></w:r></w:p>';
    const out = await parMorceaux(styledLinks(xml));
    expect(out).toContain(`<w:r><w:rPr>${S}</w:rPr><w:t>b`);
    expect(out).toContain(`<w:rPr>${S}<w:u/></w:rPr><w:t>c`);
    expect(out.split(S)).toHaveLength(3);
  });

  it("reconnaît un lien écrit comme un champ", async () => {
    const mark = (k: string) => `<w:r><w:fldChar w:fldCharType="${k}"/></w:r>`;
    const xml = `${mark("begin")}<w:r><w:instrText> HYPERLINK "https://a.fr" </w:instrText></w:r>${mark("separate")}<w:r><w:t>ici</w:t></w:r>${mark("end")}<w:r><w:t>non</w:t></w:r>`;
    const out = await parMorceaux(styledLinks(xml));
    expect(out).toContain(`<w:r><w:rPr>${S}</w:rPr><w:t>ici`);
    expect(out).toContain("<w:r><w:t>non");
  });

  it("laisse un document sans lien, et une feuille de styles illisible", async () => {
    expect(await parMorceaux(styledLinks("<w:r><w:t>a</w:t></w:r>"))).toBe("<w:r><w:t>a</w:t></w:r>");
    expect(withLinkStyle("<w:styles/>")).toBeNull();
  });
});
