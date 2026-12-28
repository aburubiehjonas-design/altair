import { describe, expect, it } from "vitest";
import { StandardFonts } from "pdf-lib";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { pageFrame, raisedLines, slideText } from "@/lib/pdf-engine/office-place";
import { scanActiveContent, scanByPieces } from "@/lib/pdf-engine/parse";
import { parseQpdfJson } from "@/lib/pdf-engine/qpdf-json";
import { lookedLines, standardFont } from "@/lib/pdf-engine/slide-rewrite";
import { encodeWith, spacedText } from "@/lib/pdf-engine/text-edit";
import { bareLines, lettersDrawn } from "@/lib/pdf-engine/word-layout";

const E = 12_700;
const shape = (text: string, font: string, y: number, size: number, high: number, attrs = "") =>
  `<p:sp><p:nvSpPr><p:cNvSpPr txBox="1"/></p:nvSpPr><p:spPr><a:xfrm${attrs}><a:off x="0" y="${y * E}"/><a:ext cx="${100 * E}" cy="${Math.round(high * size * E)}"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="${size * 100}"><a:latin typeface="${font}"/></a:rPr><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const top = (xml: string) => Number(/<a:off x="0" y="(-?\d+)"/.exec(xml)![1]) / E;

describe("diapositives : la ligne à sa hauteur", () => {
  it("Arial, Times et Courier posés avec les mesures du PDF : remontés", () => {
    expect(top(raisedLines(shape("Total", "Arial", 100, 20, 1.002)))).toBeCloseTo(100 - 0.176 * 20, 1);
    expect(top(raisedLines(shape("Total", "Times New Roman", 100, 20, 1.002)))).toBeCloseTo(100 - 0.208 * 20, 1);
    expect(top(raisedLines(shape("Total", "Courier New", 100, 20, 1.002)))).toBeCloseTo(100 - 0.23 * 20, 1);
  });
  it("police fournie par le PDF, autre police ou texte tourné : rien ne bouge", () => {
    for (const s of [
      shape("Total", "Arial", 100, 20, 1.116),
      shape("Total", "Calibri", 100, 20, 1.002),
      shape("Total", "Arial", 100, 20, 1.002, ' rot="5400000"'),
    ])
      expect(raisedLines(s)).toBe(s);
  });
  it("texte du fichier : tableaux compris, sauf ce qui est posé sous la diapositive", () => {
    const table = "<a:tbl><a:tr><a:tc><a:p><a:r><a:t>12,50</a:t></a:r></a:p></a:tc></a:tr></a:tbl>";
    const xml = `${shape("Caf&amp;é", "Arial", 100, 20, 1)}${shape("caché", "Arial", 700, 20, 1)}${table}`;
    expect(slideText(xml, 540)).toBe("Caf&é\n12,50");
  });
});

describe("Word « Même mise en page » : le cadre à sa place", () => {
  const anchor = (font: string) =>
    `<wp:anchor><wp:positionH relativeFrom="column"><wp:posOffset>508000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>1270000</wp:posOffset></wp:positionV><w:rPr><w:sz w:val="40"/><w:rFonts w:ascii="${font}"/></w:rPr></wp:anchor>`;
  it("compté depuis le bord de la page, pas depuis la marge", () => {
    const placed = pageFrame(anchor("Calibri"));
    expect(placed).toContain('<wp:positionH relativeFrom="page"><wp:posOffset>508000<');
    expect(placed).toContain('<wp:positionV relativeFrom="page"><wp:posOffset>1270000<');
  });
  it("police standard du PDF : remontée aussi ; Arial fournie : non", () => {
    expect(pageFrame(anchor("Helvetica"))).toContain(`<wp:posOffset>${1270000 - Math.round(0.176 * 20 * E)}<`);
    expect(pageFrame(anchor("Arial"))).toContain("<wp:posOffset>1270000<");
  });
});

describe("page recomposée quand LibreOffice perd des lettres", () => {
  it("police la plus proche d'après le nom", () => {
    expect(standardFont("ABCDEF+GTAmerica-Bold")).toBe(StandardFonts.HelveticaBold);
    expect(standardFont("ABCDEF+MinionPro-It")).toBe(StandardFonts.TimesRomanItalic);
    expect(standardFont("CourierNewPS-BoldItalicMT")).toBe(StandardFonts.CourierBoldOblique);
    expect(standardFont("STIXTwoText-Italic")).toBe(StandardFonts.TimesRomanItalic);
    expect(standardFont("NimbusSanL-Bold")).toBe(StandardFonts.HelveticaBold);
    expect(standardFont("NotoSansSerif")).toBe(StandardFonts.Helvetica);
  });
  it("mots réunis par police et couleur ; un nombre dessiné, sans police connue, est gardé", () => {
    const w = (text: string, x0: number, x1: number) => ({ text, x0, x1, y0: 100, y1: 112 });
    const line = (text: string, x: number, wide: number, font: string, color: string) => ({
      ...{ text, font, color, size: 10, x: x / 500, w: wide / 500 },
      ...{ y: 100 / 700, h: 12 / 700 },
    });
    const out = lookedLines(
      { w: 500, h: 700, blocks: [[[w("Chiffre", 10, 50), w("net", 53, 70), w("14,918", 200, 240)]]] },
      [line("Chiffre", 10, 40, "A+Inter-Bold", "#112233"), line("net", 53, 17, "A+Inter-Bold", "#112233")],
    );
    expect(out.map((p) => p.text)).toEqual(["Chiffre net", "14,918"]);
    expect(out[0]!.look).toMatchObject({ font: "A+Inter-Bold", color: "#112233" });
  });
});

describe("« Modifier » : police sans espace", () => {
  const codes = (letters: string) => ({
    bytes: 1,
    map: new Map([...letters].map((c) => [c, c.charCodeAt(0).toString(16)] as const)),
  });
  it("l'espace manquante devient une avance, une vraie lettre manquante est dite", () => {
    expect(encodeWith(codes("ab"), "a b")).toEqual({ hex: "6162", missing: [], blanks: 1 });
    expect(encodeWith(codes("ab"), "a c").missing).toEqual(["c"]);
    expect(spacedText(codes("ab"), "a b", 0)).toBe("[<61> -280 <62>]");
  });
  it("police qui a l'espace : inchangé", () => {
    expect(encodeWith(codes("ab "), "a b")).toEqual({ hex: "612062", missing: [], blanks: 0 });
    expect(spacedText(codes("ab "), "a b", 0)).toBe("[<6120><62>]");
  });
});

describe("très longue description de qpdf", () => {
  const inside =
    '{\n  "a": {\n    "k\\"ey": "u:é, [",\n    "vide": {},\n    "rien": [],\n    "n": -01.50,\n    "nul": null\n  },\n';
  const long = (end: string) => `${inside}  "b": [\n${"    5.,\n".repeat(2_200_000)}    true\n  ]\n${end}`;
  it("lue ligne par ligne : mêmes valeurs, et le serveur répond pendant ce temps", async () => {
    let [last, worst] = [performance.now(), 0];
    const tick = setInterval(() => {
      worst = Math.max(worst, performance.now() - last);
      last = performance.now();
    }, 5);
    const read = await parseQpdfJson<{ a: unknown; b: unknown[] }>(Buffer.from(long("}")));
    clearInterval(tick);
    expect(read.a).toEqual({ 'k"ey': "u:é, [", vide: {}, rien: [], n: -1.5, nul: null });
    expect(read.b).toHaveLength(2_200_001);
    expect(read.b.at(-1)).toBe(true);
    expect(worst).toBeLessThan(1000);
  }, 60_000);
  it("coupée en route : erreur", async () => {
    await expect(parseQpdfJson(Buffer.from(long("")))).rejects.toThrow();
  }, 60_000);
});

it("le bord d'une case n'est pas un soulignement, un trait seul en reste un", () => {
  const image = { width: 200, height: 100, per: 1, data: new Uint8Array(20_000).fill(255) };
  const dark = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) image.data[y * 200 + x] = 0;
  };
  dark(20, 20, 80, 20);
  dark(20, 40, 80, 40);
  dark(20, 20, 20, 40);
  dark(80, 20, 80, 40);
  dark(120, 60, 180, 60);
  const lines = bareLines(image as never, 200, 100);
  expect(lines).toHaveLength(1);
  expect(lines[0]!.at).toBeGreaterThan(55);
});

it("contenu actif d'une très longue description : tous les morceaux comptent", async () => {
  const sig = '"/Type": "/Sig",\n';
  const text = `${sig}${'"/Font": null,\n'.repeat(600_000)}"/JS": "u:x",\n${sig}`;
  expect(await parMorceaux(scanByPieces(text))).toEqual(scanActiveContent(text));
  expect(scanActiveContent(text)).toMatchObject({ signatures: 2, javascript: true, launch: false });
});

it("page dont les lettres sont dessinées : ses barres ne sont pas des traits", () => {
  const image = { width: 200, height: 100, per: 1, data: new Uint8Array(20_000).fill(255) };
  const word = { x0: 20, y0: 20, x1: 60, y1: 32, text: "carte" };
  for (let x = 20; x < 60; x++) image.data[31 * 200 + x] = 0;
  expect(lettersDrawn(image as never, 200, [word])).toBe(false);
  for (let y = 21; y < 30; y++) for (let x = 20; x < 60; x += 5) image.data[y * 200 + x] = 0;
  expect(lettersDrawn(image as never, 200, [word])).toBe(true);
});
