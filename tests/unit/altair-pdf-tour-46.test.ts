import { describe, expect, it } from "vitest";
import { StandardFonts } from "pdf-lib";
import { pageFrame, raisedLines, slideText } from "@/lib/pdf-engine/office-place";
import { lookedLines, standardFont } from "@/lib/pdf-engine/slide-rewrite";
import { encodeWith, spacedText } from "@/lib/pdf-engine/text-edit";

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
    expect(standardFont("ABCDEF+MinionPro-It")).toBe(StandardFonts.TimesRoman);
    expect(standardFont("CourierNewPS-BoldItalicMT")).toBe(StandardFonts.CourierBoldOblique);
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
