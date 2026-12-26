import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { oneSheet } from "@/lib/pdf-engine/one-sheet";
import { editableSlide, editableSlides } from "@/lib/pdf-engine/slide-text";
import { readMeasure } from "@/lib/pdf-engine/tables";
import { xlsxBook } from "@/lib/reports/xlsx";

// Chantier 20, tour 44 : des fichiers Excel et PowerPoint qui se modifient vraiment.
describe("mesures avec leur unité", () => {
  it.each([
    ["1,4 °C", "1.4", "°C"],
    ["-18 °C", "-18", "°C"],
    ["0,250 kg", "0.250", "kg"],
    ["12,50 €/kg", "12.50", "€/kg"],
    ["1 250 g", "1250", "g"],
  ])("%s est un nombre", (text, number, unit) => expect(readMeasure(text)).toEqual({ number, unit }));
  it.each(["12 A", "3 bis", "1.250 kg", "2h30", "kg", "06 12 34 56 78 m", "12 rue"])("%s reste du texte", (text) =>
    expect(readMeasure(text)).toBeNull(),
  );
  it("Excel garde le nombre et affiche l'unité", async () => {
    const files = unzipSync(
      await xlsxBook([
        {
          name: "a",
          rows: [
            [
              { number: "1.4", unit: "°C" },
              { number: "0.250", unit: "kg" },
              { number: "2.5", unit: "°C" },
            ],
          ],
        },
      ]),
    );
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect([...sheet.matchAll(/s="(\d+)"><v>([^<]+)/g)].map((m) => [m[1], m[2]])).toEqual([
      ["8", "1.4"],
      ["9", "0.250"],
      ["8", "2.5"],
    ]);
    const styles = strFromU8(files["xl/styles.xml"]!);
    expect(styles).toContain('formatCode="#,##0.0&quot; °C&quot;"');
    expect(styles).toContain('<cellXfs count="10">');
    expect(styles.match(/<xf /g)).toHaveLength(11);
  });
});

describe("un tableau de plusieurs pages sur une seule feuille", () => {
  const page = (n: number, ...rows: string[][]) => [
    ["Inventaire"],
    [],
    ["Produit", "Prix"],
    ...rows,
    [],
    [`Page ${n}/3`],
  ];
  it("en-tête, pied et titres écrits une fois", () => {
    const { rows, dropped } = oneSheet([page(1, ["Riz", "2,50"]), page(2, ["Sel", "1,10"]), page(3, ["Thé", "8,40"])]);
    expect(rows).toEqual([
      ["Inventaire"],
      [],
      ["Produit", "Prix"],
      ["Riz", "2,50"],
      ["Sel", "1,10"],
      ["Thé", "8,40"],
      [],
      ["Page 3/3"],
    ]);
    expect(dropped).toBeGreaterThan(0);
  });
  it("« Semaine 12 », « Semaine 13 » : chaque titre et chaque tableau restent", () => {
    const week = (n: number) => [[`Semaine ${n}`], [], ["Jour", "Matin"], ["Lundi", "1,4 °C"]];
    expect(oneSheet([week(12), week(13)])).toEqual({ rows: [...week(12), [], ...week(13)], dropped: 0 });
  });
  it("un total identique sur deux pages n'est pas un pied", () => {
    const p = (t: string) => [["Riz", t], ["Sel", t], [], ["Total", "10,00"]];
    expect(oneSheet([p("1"), p("2")]).dropped).toBe(0);
  });
});

const E = 12700;
const text = (x: number, y: number, w: number, t: string, size = 10) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="9" name=""/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${size * 1.1 * E}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr wrap="none"/><a:p><a:r><a:rPr sz="${size * 100}"/><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp>`;
const stroke = (x: number, y: number, w: number, h: number) =>
  `<p:sp><p:spPr><a:xfrm><a:off x="${x * E}" y="${y * E}"/><a:ext cx="${w * E}" cy="${h * E}"/></a:xfrm><a:prstGeom prst="line"/><a:ln w="6350"><a:solidFill><a:srgbClr val="444444"/></a:solidFill></a:ln></p:spPr></p:sp>`;
const slide = (...shapes: string[]) => `<p:sld><p:cSld><p:spTree>${shapes.join("")}</p:spTree></p:cSld></p:sld>`;
const paras = (xml: string) =>
  [...xml.matchAll(/<a:p>(.*?)<\/a:p>/gs)].map((p) => [...p[1]!.matchAll(/<a:t>([^<]*)/g)].map((t) => t[1]).join(""));

describe("diapositives", () => {
  it("les lignes d'une phrase font un paragraphe, une puce en ouvre un autre", () => {
    const r = editableSlide(
      slide(
        text(50, 100, 200, "Notre carte change chaque sai-"),
        text(50, 112, 198, "son avec des produits livrés le"),
        text(50, 124, 60, "matin même."),
        text(50, 136, 90, "• Carte des vins"),
      ),
    );
    expect(paras(r.xml)).toEqual([
      "Notre carte change chaque saison avec des produits livrés le matin même.",
      "• Carte des vins",
    ]);
    expect(r.xml.match(/<p:sp>/g)).toHaveLength(1);
  });
  it("deux colonnes ne se mélangent pas, un exposant rejoint son mot", () => {
    const r = editableSlide(
      slide(
        text(50, 100, 40, "25 m"),
        text(90, 99, 4, "2", 6),
        text(300, 100, 80, "À droite"),
        text(50, 400, 40, "Loin"),
      ),
    );
    expect(paras(r.xml)).toEqual(["25 m2", "À droite", "Loin"]);
    expect(r.xml).toContain('baseline="30000" sz="1000"');
  });
  it("tableau tracé : un vrai tableau, ses traits et ses zones retirés", () => {
    const lines = [0, 100, 200]
      .map((x) => stroke(50 + x, 100, 0, 40))
      .concat([0, 20, 40].map((y) => stroke(50, 100 + y, 200, 0)));
    const cells = [
      text(54, 104, 40, "Mois"),
      text(154, 104, 40, "Total"),
      text(54, 124, 40, "Mars"),
      text(154, 124, 40, "47"),
    ];
    const r = editableSlide(slide(...lines, ...cells));
    expect(r.tables).toBe(1);
    expect(r.xml).not.toContain("<p:sp>");
    expect(r.xml.match(/<a:tr /g)).toHaveLength(2);
    expect(paras(r.xml)).toEqual(["Mois", "Total", "Mars", "47"]);
  });
  it("un texte qui déborde de sa case, ou des formes groupées : la page ne change pas", () => {
    const lines = [0, 100, 200]
      .map((x) => stroke(50 + x, 100, 0, 40))
      .concat([0, 20, 40].map((y) => stroke(50, 100 + y, 200, 0)));
    const wide = slide(
      ...lines,
      text(54, 104, 120, "Trop long"),
      text(180, 104, 40, "Total"),
      text(54, 124, 40, "Mars"),
    );
    expect(editableSlide(wide)).toMatchObject({ tables: 0, xml: wide });
    const grouped = slide(`<p:grpSp>${text(50, 100, 200, "a b")}${text(50, 112, 200, "c d")}</p:grpSp>`);
    expect(editableSlide(grouped).xml).toBe(grouped);
  });
});

describe("présentations très chargées", () => {
  const E = 12_700;
  const at = (x: number, y: number, w: number, h: number) =>
    `<a:xfrm><a:off x="${Math.round(x * E)}" y="${Math.round(y * E)}"/><a:ext cx="${Math.round(w * E)}" cy="${Math.round(h * E)}"/></a:xfrm>`;
  const stroke = (x: number, y: number, w: number, h: number) =>
    `<p:sp><p:spPr>${at(x, y, w, h)}<a:prstGeom prst="line"/><a:ln w="6350"/></p:spPr></p:sp>`;
  const words = (x: number, y: number, w: number, h: number, t: string) =>
    `<p:sp><p:cNvSpPr txBox="1"/><p:spPr>${at(x, y, w, h)}</p:spPr><p:txBody><a:p><a:r><a:rPr sz="${h * 100}"/><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const grid = (n: number) => {
    const step = 1000 / n;
    const lines = Array.from({ length: n + 1 }, (_, i) => stroke(i * step, 0, 0, 1000) + stroke(0, i * step, 1000, 0));
    const texts = Array.from({ length: n }, (_, i) => words((i + 0.3) * step, (i + 0.3) * step, 0.4 * step, 6, "ab"));
    return `<p:sld>${lines.join("")}${texts.join("")}</p:sld>`;
  };
  it("un tableau ordinaire se modifie, un papier quadrillé reste tel quel", () => {
    expect(editableSlide(grid(10)).tables).toBe(1);
    expect(editableSlide(grid(60))).toMatchObject({ xml: grid(60), tables: 0, left: true });
  });
  it("le travail est compté sur toute la présentation", async () => {
    const slides = Array.from({ length: 20 }, (_, i) => [`ppt/slides/slide${i + 1}.xml`, strToU8(grid(20))]);
    const done = await editableSlides(zipSync(Object.fromEntries(slides)));
    expect(done).toMatchObject({ tables: 12, left: 8 });
  });
  it("des milliers de morceaux sur une ligne se lisent vite", () => {
    const xml = `<p:sld>${Array.from({ length: 3900 }, (_, i) => words(i * 3, 10, 3, 10, "abcdefgh ".repeat(20))).join("")}</p:sld>`;
    const start = performance.now();
    expect(editableSlide(xml).merged).toBe(3900);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
