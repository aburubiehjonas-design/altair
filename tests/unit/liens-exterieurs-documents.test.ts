import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  cleanHtml as cleanHtmlSteps,
  cleanOpenDocumentXml as cleanOpenDocumentXmlSteps,
  cleanRelationships as cleanRelationshipsSteps,
  withoutExternalLinks,
} from "@/lib/pdf-engine/external-links";
import { dUneTraite } from "../aides/d-une-traite";

const cleanHtml = (texte: string) => dUneTraite(cleanHtmlSteps(texte));
const cleanOpenDocumentXml = (texte: string) => dUneTraite(cleanOpenDocumentXmlSteps(texte));
const cleanRelationships = (texte: string) => dUneTraite(cleanRelationshipsSteps(texte));

/** Audit 360°, chantier 13, tour 9 : un document converti ne va rien lire hors de lui-même. */
const FILE = "file:///srv/exemple.png";

describe("OpenDocument", () => {
  it("retire les contenus extérieurs, quelle que soit l'écriture du lien", () => {
    for (const v of [
      FILE,
      "&#102;ile:///srv/exemple.png",
      "http://exemple.test/a.png",
      "//serveur/partage/a.png",
      "/srv/exemple.png",
      "../../exemple.png",
      " file:///srv/exemple.png",
      "&inconnue;",
    ])
      for (const q of ['"', "'"]) {
        const r = cleanOpenDocumentXml(`<draw:image draw:name="a > b" xlink:href=${q}${v}${q}/>`);
        expect(r.removed, v).toBe(1);
        expect(r.text).toBe(`<draw:image draw:name="a > b" xlink:href=""/>`);
      }
    // Le nom de l'espace « xlink » est libre dans un document.
    expect(cleanOpenDocumentXml(`<text:section-source z:href="${FILE}"/>`).removed).toBe(1);
  });
  it("garde ce qui est dans le document et les liens cliquables", () => {
    const x =
      '<draw:image xlink:href="Pictures/1.png"/><draw:object xlink:href="./Object 1"/><text:a xlink:href="https://altair.paris/a?b=1&amp;c=2">site</text:a><text:a xlink:href="mailto:a@exemple.test">e</text:a><text:a xlink:href="#p1">p</text:a>';
    expect(cleanOpenDocumentXml(x)).toEqual({ text: x, removed: 0, quiet: 0 });
  });
  it("l'adresse du modèle est retirée sans l'annoncer", () => {
    expect(cleanOpenDocumentXml('<meta:template xlink:href="/home/x/m.ott"/>')).toMatchObject({ removed: 0, quiet: 1 });
  });
});

describe("Word, Excel, PowerPoint", () => {
  const T = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const rel = (type: string, target: string, more = "") =>
    `<Relationship Id="r1" Type="${T}/${type}" Target="${target}"${more}/>`;
  const EXT = ' TargetMode="External"';
  it("retire l'image liée, même relative ou sans « External »", () => {
    expect(cleanRelationships(rel("image", "http://exemple.test/a.png", EXT)).removed).toBe(1);
    expect(cleanRelationships(rel("image", "a.png", EXT)).removed).toBe(1);
    expect(cleanRelationships(rel("image", FILE)).removed).toBe(1);
    expect(cleanRelationships(rel("image", FILE, EXT)).text).toBe(rel("image", "lien-retire-1", EXT));
  });
  it("garde les parties du document et les liens cliquables", () => {
    for (const x of [
      rel("image", "../media/image1.png"),
      rel("styles", "/word/styles.xml"),
      rel("hyperlink", "https://altair.paris/", EXT),
      rel("hyperlink", "#Feuille2!A1", EXT),
    ])
      expect(cleanRelationships(x)).toEqual({ text: x, removed: 0, quiet: 0 });
  });
  it("modèle et classeur lié : retirés sans l'annoncer (rien ne manque sur la page)", () => {
    expect(cleanRelationships(rel("attachedTemplate", "file:///C:/Normal.dotm", EXT)).quiet).toBe(1);
    expect(cleanRelationships(rel("externalLinkPath", "Classeur2.xlsx", EXT)).quiet).toBe(1);
  });
});

describe("page web", () => {
  it("retire ce qui se chargerait tout seul, garde le texte, les liens et les images incluses", () => {
    const r = cleanHtml(
      `<link rel=stylesheet href="http://x.test/a.css"><p style="background:url('${FILE}')">Menu</p><img alt=">" src="${FILE}"><iframe src=${FILE}></iframe><object data='${FILE}'></object><img src="data:image/png;base64,AAAA"><a href="https://altair.paris">site</a>`,
    );
    expect(r.text).not.toMatch(/file:|x\.test/);
    expect(r.text).toContain("Menu");
    expect(r.text).toContain('src="data:image/png;base64,AAAA"');
    expect(r.text).toContain('<a href="https://altair.paris">site</a>');
    expect(r.removed).toBe(5);
  });
});

describe("document entier", () => {
  const odt = (href: string) =>
    zipSync({
      mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
      "content.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><a><draw:image xlink:href="${href}"/>Crème</a>`),
      "Pictures/1.png": new Uint8Array([1, 2, 3]),
    });
  it("un document ordinaire n'est pas réécrit", async () => {
    const b = odt("Pictures/1.png");
    expect((await withoutExternalLinks("odt", b)).bytes).toBe(b);
    const txt = strToU8("src=file:///a");
    expect((await withoutExternalLinks("txt", txt)).bytes).toBe(txt);
  });
  it("le document réécrit garde tout le reste, « mimetype » en premier et sans compression", async () => {
    const r = await withoutExternalLinks("odt", odt(FILE));
    expect(r.removed).toBe(1);
    const f = unzipSync(r.bytes);
    expect(Object.keys(f)[0]).toBe("mimetype");
    expect(strFromU8(r.bytes.subarray(30, 77), true)).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
    expect(strFromU8(f["content.xml"]!)).toContain('xlink:href=""/>Crème');
    expect([...f["Pictures/1.png"]!]).toEqual([1, 2, 3]);
  });
  it("un codage qui cacherait les liens est refusé", async () => {
    const b = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.text"),
      "content.xml": new Uint8Array(Buffer.from(`<a xlink:href="${FILE}"/>`, "utf16le")),
    });
    await expect(withoutExternalLinks("odt", b)).rejects.toThrow(/codage/);
  });
  it("des centaines de milliers de balises sont lues par morceaux : le serveur répond entre deux (C13-175)", async () => {
    const big = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.text"),
      "content.xml": strToU8(`<a>${"<b/>".repeat(400_000)}<draw:image xlink:href="${FILE}"/></a>`),
    });
    let turns = 0;
    let over = false;
    const tick = () => {
      turns++;
      if (!over) setImmediate(tick);
    };
    setImmediate(tick);
    expect((await withoutExternalLinks("odt", big)).removed).toBe(1);
    over = true;
    // Selon la quantité de texte, pas selon la vitesse de la machine.
    expect(turns).toBeGreaterThan(10);
  });
  it("reste rapide sur un texte fabriqué", () => {
    const t = performance.now();
    for (const s of ["<Relationship ", 'href="', "<link ", "url(", "src=", "&#", "<", 'href=" '])
      for (const f of [cleanHtml, cleanOpenDocumentXml, cleanRelationships]) f(s.repeat(200_000));
    expect(performance.now() - t).toBeLessThan(5_000);
  });
});
