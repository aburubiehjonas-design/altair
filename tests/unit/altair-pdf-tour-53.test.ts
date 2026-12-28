import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isSlides } from "@/lib/pdf-engine/office";
import { framedPages, slideText } from "@/lib/pdf-engine/office-place";
import { wordRetention } from "@/lib/pdf-engine/retention";
import { editableSlide, officeFonts } from "@/lib/pdf-engine/slide-text";
import { fontOf } from "@/lib/pdf-engine/font-names";

// Chantier 20, tour 53 : 187 documents passés en PowerPoint et relus, mot par mot.
const E = 12700;
const text = (x: number, y: number, w: number, t: string, { size = 10, font = "Calibri" } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="9" name=""/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${size * 1.1 * E}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr wrap="none"/><a:p><a:r><a:rPr sz="${size * 100}"><a:solidFill><a:srgbClr val="aa0000"/></a:solidFill><a:latin typeface="${font}"/></a:rPr><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp>`;
const slide = (...shapes: string[]) => `<p:sld><p:cSld><p:spTree>${shapes.join("")}</p:spTree></p:cSld></p:sld>`;
const paras = (xml: string) =>
  [...xml.matchAll(/<a:p>(.*?)<\/a:p>/gs)].map((p) => [...p[1]!.matchAll(/<a:t>([^<]*)/g)].map((t) => t[1]).join(""));

describe("listes d'une diapositive", () => {
  it("une puce posée à part devient une vraie puce, son texte garde son retrait", () => {
    const r = editableSlide(
      slide(
        text(50, 100, 18, "•"),
        text(68, 100, 200, "Une première ligne qui continue"),
        text(68, 112, 60, "en dessous"),
        text(50, 124, 18, "•"),
        text(68, 124, 60, "Deuxième"),
      ),
    ).xml;
    expect(paras(r)).toEqual(["Une première ligne qui continue en dessous", "Deuxième"]);
    expect(r.match(/marL="228600" indent="-228600"/g)).toHaveLength(2);
    expect(r).toContain('<a:buFont typeface="Calibri"/><a:buChar char="•"/>');
    expect(r).toContain('<a:buClr><a:srgbClr val="aa0000"/></a:buClr>');
    expect(slideText(r)).toBe("• Une première ligne qui continue en dessous\n• Deuxième");
  });
  it("un numéro et un tiret restent du texte, suivis d'une tabulation", () => {
    const r = editableSlide(
      slide(
        text(50, 100, 15, "1."),
        text(68, 100, 60, "Entrée"),
        text(50, 112, 15, "–"),
        text(68, 112, 60, "Plat"),
        text(50, 124, 90, "Après la liste"),
      ),
    ).xml;
    expect(paras(r)).toEqual(["1.\tEntrée", "–\tPlat", "Après la liste"]);
  });
  it("un signe moins collé à son montant n'est pas une puce", () => {
    const r = editableSlide(slide(text(50, 100, 4, "-"), text(54, 100, 30, "5,00"))).xml;
    expect(paras(r)).toEqual(["-5,00"]);
  });
  it("un trait de tableau entre les deux : ce n'est pas une liste", () => {
    const rule = `<p:sp><p:spPr><a:xfrm><a:off x="${64 * E}" y="${90 * E}"/><a:ext cx="0" cy="${40 * E}"/></a:xfrm><a:prstGeom prst="line"/></p:spPr></p:sp>`;
    const r = editableSlide(slide(rule, text(50, 100, 10, "A."), text(68, 100, 60, "Entrée"))).xml;
    expect(paras(r)).toEqual(["A.", "Entrée"]);
  });
});

describe("paragraphes d'une diapositive", () => {
  it("texte à chasse fixe : chaque ligne reste seule", () => {
    const font = "Courier New";
    const r = editableSlide(
      slide(text(50, 100, 200, "total 12,00 reste 4,00", { font }), text(50, 112, 200, "total 15,00", { font })),
    ).xml;
    expect(paras(r)).toEqual(["total 12,00 reste 4,00", "total 15,00"]);
  });
  it("texte justifié : les espaces doublées disparaissent, la largeur vient du PDF", () => {
    const shapes = [
      text(50, 100, 180, "Notre  carte  change  chaque"),
      text(50, 112, 210, "saison avec des produits"),
      text(50, 124, 190, "livrés chaque matin par"),
      text(50, 136, 60, "le maraîcher"),
    ];
    const page = [100, 112, 124].map((y) => [{ x0: 50, x1: 250, y0: y, y1: y + 11, text: "ligne" }]);
    const r = editableSlide(slide(...shapes), undefined, page).xml;
    expect(r).toContain('algn="just"');
    expect(r).toContain(`cx="${201 * E}"`);
    expect(paras(r)).toEqual([
      "Notre carte change chaque saison avec des produits livrés chaque matin par le maraîcher",
    ]);
  });
});

describe("noms de polices d'Office", () => {
  it.each([
    ["Inter-Italic", 'i="1"', 'typeface="Inter"'],
    ["NimbusRoman-Bold", 'b="1"', 'typeface="Times New Roman"'],
    ["OpenSans-Regular", "<a:rPr", 'typeface="Open Sans"'],
  ])("%s", (name, flag, font) => {
    const xml = officeFonts(`<a:rPr sz="1000"><a:latin typeface="${name}"/></a:rPr>`);
    expect(xml).toContain(flag);
    expect(xml).toContain(font);
  });
  it("un nom déjà bon ne change pas", () => {
    const xml = '<a:rPr sz="1000"><a:latin typeface="Times New Roman"/></a:rPr>';
    expect(officeFonts(xml)).toBe(xml);
    expect(fontOf("DejaVuSans").font).toBe("DejaVu Sans");
    expect(fontOf("OpenSymbol").font).toBe("OpenSymbol");
  });
});

describe("présentation ou document couché", () => {
  const page = (w: number, h: number, words = 50, text = "mot") => ({
    w,
    h,
    blocks: [[Array.from({ length: words }, () => ({ text }))]],
  });
  it.each([
    ["diapositive de texte", [page(960, 540)], 0, 0, true],
    ["graphiques", [page(720, 540), page(720, 540)], 6, 1, true],
    ["tableau de diapositive", [page(960, 540)], 0, 1, false],
    ["lettre en A4 couché", [page(842, 595)], 0, 0, false],
    ["affiche A4 dessinée", [page(842, 595)], 3, 0, true],
    ["facture A4 couchée, un logo", [page(842, 595)], 1, 1, false],
    ["diapositive en arabe", [page(960, 540, 5, "مرحبا")], 3, 0, false],
    ["étiquette", [page(400, 200)], 1, 0, false],
    ["page debout", [page(595, 842)], 3, 0, false],
    ["export couché très écrit", [page(960, 540, 400)], 3, 0, false],
  ])("%s", (_, pages, drawings, tables, expected) => expect(isSlides(pages, { drawings, tables })).toBe(expected));
});

describe("étiquettes écrites de biais", () => {
  it("les miettes recoupées autrement ne font pas refuser le document", async () => {
    const kept = await wordRetention("o ry t eg Ca Série", "gor y te aC Série", true);
    expect(kept).toBe(1);
  });
  it("un mot absent reste perdu, un chiffre aussi", async () => {
    expect(await wordRetention("pas de sel 12", "sel de", true)).toBe(0.5);
  });
});

describe("« Même mise en page » : pages converties une à une puis réunies", () => {
  const page = (words: string, picture: string, { link = "" } = {}) =>
    zipSync({
      "[Content_Types].xml": strToU8('<Types><Default Extension="xml" ContentType="application/xml"/></Types>'),
      "word/_rels/document.xml.rels": strToU8(
        `<Relationships><Relationship Id="rId1" Type="http://x/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://x/image" Target="media/image1.png"/>${link ? `<Relationship Id="rId3" Type="http://x/hyperlink" Target="${link}" TargetMode="External"/>` : ""}</Relationships>`,
      ),
      "word/media/image1.png": strToU8(picture),
      "word/document.xml": strToU8(
        `<w:document><w:body><w:p><wp:anchor><wp:positionH relativeFrom="column"><wp:posOffset>5</wp:posOffset></wp:positionH><wp:docPr id="1" name=""/><a:blip r:embed="rId2"/><w:t>${words}</w:t></wp:anchor></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`,
      ),
    });
  const sizes = [
    { w: 595, h: 842 },
    { w: 842, h: 595 },
  ];

  it("garde le format de chaque page, range une fois l'image répétée et suit les liens", async () => {
    const files = unzipSync(
      (await framedPages([page("un", "logo"), page("deux", "logo", { link: "https://exemple.fr" })], sizes))!,
    );
    const xml = strFromU8(files["word/document.xml"]!);
    expect([...xml.matchAll(/<w:pgSz [^>]*>/g)].map((m) => m[0])).toEqual([
      '<w:pgSz w:w="11900" w:h="16840"/>',
      '<w:pgSz w:w="16840" w:h="11900" w:orient="landscape"/>',
    ]);
    expect([...xml.matchAll(/docPr id="(\d+)"/g)].map((m) => m[1])).toEqual(["1", "2"]);
    expect(xml).toContain('r:embed="p2rId2"');
    expect(xml).not.toContain('relativeFrom="column"');
    expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toEqual(["word/media/image1.png"]);
    const links = strFromU8(files["word/_rels/document.xml.rels"]!);
    expect(links.match(/Target="media\/image1\.png"/g)).toHaveLength(2);
    expect(links).toContain('Id="p2rId3" Type="http://x/hyperlink" Target="https://exemple.fr" TargetMode="External"');
    expect(links.match(/styles\.xml/g)).toHaveLength(1);
    expect(strFromU8(files["[Content_Types].xml"]!)).toContain('Extension="png" ContentType="image/png"');
  });

  it("deux images différentes de même nom restent deux images ; un compte de pages différent est refusé", async () => {
    const files = unzipSync((await framedPages([page("un", "logo"), page("deux", "photo")], sizes))!);
    expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toHaveLength(2);
    expect(await framedPages([page("un", "logo")], sizes)).toBeNull();
  });
});

it("polices de bureau : le serveur et les contrôles en ligne ont les mêmes remplaçantes", () => {
  const packages = [
    "fonts-crosextra-carlito",
    "fonts-crosextra-caladea",
    "deploy/polices-office.conf /etc/fonts/local.conf",
  ];
  for (const file of ["Dockerfile", ".github/workflows/ci.yml"])
    for (const p of packages) expect(readFileSync(file, "utf8"), file).toContain(p);
});
