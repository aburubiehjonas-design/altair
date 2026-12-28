import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { countText, isSearchableScan } from "@/lib/pdf-engine/hidden-layer";
import { pageFrame, placedStrokes, ranked, sharedAnchors, uprightFrame } from "@/lib/pdf-engine/office-place";
import { certainWords } from "@/lib/pdf-engine/scan-words";

const count = (s: string, named: Parameters<typeof countText>[1] = () => null) =>
  countText(new TextEncoder().encode(s), named);
const image = { hidden: 0, shown: 0, images: 1 };

describe("texte posé sans être dessiné", () => {
  it("le mode suit q et Q, et entre dans un bloc réutilisable", () => {
    const t = count("q 3 Tr BT (cache) Tj ET Q BT (vu) Tj ET /Im1 Do", () => image);
    expect(t.hidden).toBeGreaterThan(t.shown);
    expect([t.shown > 0, t.images]).toEqual([true, 1]);
    const modes: number[] = [];
    count("3 Tr /Fm1 Do 0 Tr /Fm1 Do", (_, mode) => (modes.push(mode), null));
    expect(modes).toEqual([3, 0]);
  });
  it("un scan cherchable, même numéroté ; pas une page ordinaire, ni un texte caché sans image", () => {
    const hidden = "3 Tr BT (une longue ligne lue par OCR) Tj ET ";
    expect(isSearchableScan(count(`/Im1 Do ${hidden} 0 Tr BT (12) Tj ET`, () => image))).toBe(true);
    expect(isSearchableScan(count(`/Im1 Do BT (du vrai texte) Tj ET`, () => image))).toBe(false);
    expect(isSearchableScan(count(hidden))).toBe(false);
  });
});

describe("mots d'un scan réécrits par-dessus l'image", () => {
  const w = (text: string, conf: number, line: number) => ({ text, conf, line, box: { x: 0, y: 0, w: 9, h: 9 } });
  it("un logo pris pour une lettre reste dans l'image ; un chiffre et un mot sûr sont repris", () => {
    const words = [w("h", 59, 1), w("4", 40, 2), w("TVA", 92, 3), w("prix", 45, 4), w("net", 45, 4)];
    expect(certainWords(words as never).map((x) => x.text)).toEqual(["4", "TVA", "prix", "net"]);
  });
  it("sans image dessous, seul un signe bien plus haut que le texte est laissé au dessin", () => {
    const tall = { ...w("h", 59, 1), box: { x: 0, y: 0, w: 30, h: 40 } };
    const words = [tall, w("de", 45, 2), w("prix", 90, 3), w("net", 90, 3)];
    expect(certainWords(words as never, true).map((x) => x.text)).toEqual(["de", "prix", "net"]);
  });
});

describe("cadres d'une page de Word", () => {
  const frame = "<mc:AlternateContent><mc:Choice>x</mc:Choice></mc:AlternateContent>";
  const line = "<w:pict>trait</w:pict>";
  const paragraph = (inside: string) => `<w:body><w:p><w:r><w:rPr></w:rPr>${inside}</w:r></w:p></w:body>`;
  const plain = (xml: string) => xml.replace(/<\/w:r><\/w:p><w:p><w:pPr>.*?<\/w:pPr><w:r>/g, "");
  it("partagés entre plusieurs paragraphes, rien de perdu ni déplacé", async () => {
    const xml = paragraph((frame + line).repeat(80));
    const out = await parMorceaux(sharedAnchors(xml));
    expect(out.split("<w:p>")).toHaveLength(5);
    expect(plain(out)).toBe(xml);
  });
  it("vingt paragraphes de plus au maximum", async () => {
    const out = await parMorceaux(sharedAnchors(paragraph(frame.repeat(3000))));
    expect(out.split("<w:p>").length).toBeLessThanOrEqual(22);
  });
  it("peu de cadres, un cadre dans un autre ou un lien autour : page laissée telle quelle", async () => {
    const nested = `<mc:AlternateContent>${frame.repeat(60)}</mc:AlternateContent>`;
    for (const inside of [frame.repeat(10), nested, `<w:hyperlink>${frame.repeat(60)}</w:hyperlink>`]) {
      const xml = paragraph(inside);
      expect(await parMorceaux(sharedAnchors(xml))).toBe(xml);
    }
  });
  it("aucun cadre n'écarte les autres, et chacun se clique", () => {
    const out = pageFrame('<wp:anchor behindDoc="1" distT="0"><wp:wrapSquare wrapText="bothSides"/></wp:anchor>');
    expect(out).toBe('<wp:anchor behindDoc="0" distT="0"><wp:wrapNone/></wp:anchor>');
  });
});

describe("traits d'un tableau réunis en une forme", () => {
  const shape = (coordsize: string, path: string, size = ";width:1pt;height:1pt") =>
    `<v:shape id="a" coordsize="${coordsize}" path="${path}" style="margin-left:18pt;margin-top:68pt${size}"/>`;
  it("quatre lignes et un bord, écrits en escalier, reviennent l'un sous l'autre", () => {
    const out = placedStrokes(
      shape("401,301", "m0,0l100,0xm100,100l200,100xm200,200l300,200xm300,300l400,300xm400,0l400,300xe"),
    );
    expect(out).toBe(
      shape(
        "101,301",
        "m0,0l100,0m0,100l100,100m0,200l100,200m0,300l100,300m0,0l0,300e",
        ";width:2.86pt;height:8.53pt",
      ),
    );
  });
  it("un angle ouvert n'est plus fermé par une diagonale", () => {
    expect(placedStrokes(shape("101,51", "m100,50l0,50l0,0xe"))).toContain('path="m100,50l0,50l0,0e"');
  });
  it("cadres fermés, ou dessin d'une autre sorte : inchangés", () => {
    for (const path of [
      "m0,9l9,9l9,0l0,0l0,9xm3,9l6,9l6,0l3,0l3,9xe",
      "m,l,21600l21600,21600l21600,xe",
      "m0,0c1,1,2,2,3,3e",
    ])
      expect(placedStrokes(shape("10,10", path))).toBe(shape("10,10", path));
  });
});

describe("ordre et largeur des cadres", () => {
  it("un aplat reprend son rang, sous les textes ; sans rang connu, rien ne change", () => {
    const shape = '<v:shape id="shape_0" ID="Shape53" fillcolor="white" style="position:absolute;margin-left:9pt"/>';
    expect(ranked(shape, new Map([["Shape53", 40]]))).toContain('style="position:absolute;z-index:42;margin-left:9pt"');
    expect(ranked(shape, new Map([["Shape5", 40]]))).toBe(shape);
    expect(ranked(shape, undefined)).toBe(shape);
  });
  it("un cadre de texte est élargi, pas une image ni un texte tourné", () => {
    const frame = (more: string) => `<wp:anchor><wp:extent cx="100000" cy="9"/>${more}<a:ext cx="100000" cy="9"/>`;
    expect(pageFrame(frame('<wps:cNvSpPr txBox="1"/>')).match(/cx="178100"/g)).toHaveLength(2);
    for (const more of ["<pic:pic/>", '<wps:cNvSpPr txBox="1"/><a:xfrm rot="5400000"/>'])
      expect(pageFrame(frame(more))).toBe(frame(more));
  });
});

describe("texte vertical", () => {
  const frame = (rot: string, x: number, y: number) =>
    `<wp:anchor><wp:posOffset>${x}</wp:posOffset><wp:posOffset>${y}</wp:posOffset><wp:extent cx="2000000" cy="200000"/><wps:cNvSpPr txBox="1"/><a:xfrm${rot}><a:ext cx="2000000" cy="200000"/></a:xfrm><wps:bodyPr wrap="square"/></wp:anchor>`;
  const at = (xml: string) => [...xml.matchAll(/posOffset>(-?\d+)</g)].map((m) => Number(m[1]));
  it("qui monte : cadre droit au même milieu, agrandi vers le haut", () => {
    const out = uprightFrame(frame(' rot="16200000"', 1_000_000, 3_000_000));
    expect(out).toContain('<wp:extent cx="200000" cy="2838100"/>');
    expect(out).toContain('vert="vert270"');
    expect(out).not.toContain("rot=");
    expect(at(out)).toEqual([1_900_000, 2_100_000 - 838_100]);
  });
  it("qui descend : agrandi vers le bas ; un texte droit ne change pas", () => {
    const out = uprightFrame(frame(' rot="5400000"', 1_000_000, 3_000_000));
    expect(out).toContain('vert="vert"');
    expect(at(out)).toEqual([1_900_000, 2_100_000]);
    expect(uprightFrame(frame("", 1, 2))).toBe(frame("", 1, 2));
  });
});
