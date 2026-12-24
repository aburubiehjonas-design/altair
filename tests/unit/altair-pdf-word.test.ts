import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docx, safeLink, type Para, type Table } from "@/lib/pdf-engine/docx";
import type { PlacedWord } from "@/lib/pdf-engine/rows";
import { turnOf } from "@/lib/pdf-engine/upright";
import {
  fontOf,
  joinLines,
  looseTables,
  pageItems,
  parseLayout,
  parseStyles,
  type WordPage,
} from "@/lib/pdf-engine/word-layout";

/** Mots posés sur une ligne : 5 points par lettre, 10 points de haut. */
const line = (text: string, x: number, y: number): PlacedWord[] => {
  let at = x;
  return text.split(" ").map((t) => {
    const w = { x0: at, x1: at + t.length * 5, y0: y, y1: y + 10, text: t };
    at = w.x1 + 2.8;
    return w;
  });
};
const page = (blocks: PlacedWord[][][]): WordPage => ({ w: 595, h: 842, blocks, zones: [], images: [] });
const margin = { left: 50, right: 50, top: 40 };
const textOf = (p: Para) => p.runs.map((r) => r.text).join("");
const items = (blocks: PlacedWord[][][]) => pageItems(page(blocks), undefined, undefined, margin);

describe("PDF en Word : mots, polices et liens", () => {
  it("mot coupé en fin de ligne recollé, mot composé gardé", () => {
    const glued = (a: string, b: string) => {
      const j = joinLines(a, b);
      return j.before + j.glue + b;
    };
    expect(glued("une mai-", "son")).toBe("une maison");
    expect(glued("un rendez-", "vous")).toBe("un rendez-vous");
    expect(glued("est-", "il venu")).toBe("est-il venu");
    expect(glued("Seine-", "Maritime")).toBe("Seine-Maritime");
    expect(glued("fin", "début")).toBe("fin début");
  });
  it("polices reconnues sous leur nom de fichier", () => {
    expect(fontOf("ABCDEF+Helvetica-BoldOblique")).toEqual({ font: "Arial", bold: true, italic: true });
    expect(fontOf("TimesNewRomanPS-BoldMT")).toEqual({ font: "Times New Roman", bold: true, italic: false });
    expect(fontOf("ABCDEF+OpenSans-Regular")).toEqual({ font: "Open Sans", bold: false, italic: false });
  });
  it("un lien ne mène qu'à un site ou à une adresse", () => {
    expect(safeLink("https://altair.paris")).toBe("https://altair.paris");
    expect(safeLink("mailto:a@exemple.fr")).toBe("mailto:a@exemple.fr");
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "\\\\serveur\\x", undefined])
      expect(safeLink(bad)).toBeUndefined();
  });
  it("sorties de Poppler lues, accents et apostrophes compris", () => {
    const [p] = parseLayout(
      '<page width="595.3" height="841.9"><flow><block xMin="1"><line xMin="1"><word xMin="1.5" yMin="2" xMax="3" yMax="4">L&apos;été &amp; &lt;b&gt;</word></line></block></flow></page>',
    );
    expect(p!.blocks).toEqual([[[{ x0: 1.5, y0: 2, x1: 3, y1: 4, text: "L'été & <b>" }]]]);
    const zones = parseStyles(
      '<page number="1"><fontspec id="0" size="30" family="Arial-Bold" color="#FF0000"/></page><page number="2"><text top="30" left="60" width="90" height="30" font="0"><a href="https://a.fr/?x=1&amp;y=2">x</a></text></page>',
      3,
    );
    expect(zones[1]).toEqual([
      {
        x0: 20,
        y0: 10,
        x1: 50,
        y1: 20,
        style: { font: "Arial", bold: true, italic: false, size: 10, color: "ff0000", link: "https://a.fr/?x=1&y=2" },
      },
    ]);
  });
  it("sens de lecture d'une page tournée", () => {
    const down = [line("a", 100, 10), line("b", 100, 60)].flat();
    expect(turnOf([line("a b c", 10, 10)])).toBe(0);
    expect(turnOf([down])).toBe(270);
    expect(turnOf([[...down].reverse()])).toBe(90);
    expect(turnOf([line("a b c", 10, 10).reverse()])).toBe(180);
    expect(turnOf([])).toBe(0);
  });
});

describe("PDF en Word : paragraphes et tableaux", () => {
  it("les lignes d'un paragraphe sont réunies, une puce en commence un autre", () => {
    const got = items([
      [
        line("Une phrase assez longue pour aller", 50, 100),
        line("à la ligne sans couper le texte ici", 50, 112),
        line("• Premier point", 50, 124),
        line("• Second point", 50, 136),
      ],
    ]);
    expect(got.map((i) => i.kind)).toEqual(["para", "para", "para"]);
    expect(textOf(got[0] as Para)).toBe("Une phrase assez longue pour aller à la ligne sans couper le texte ici");
    expect(textOf(got[2] as Para)).toBe("• Second point");
  });
  it("cases alignées sans trait : un tableau, chiffres à droite ; deux colonnes de prose : non", () => {
    const rows = [
      ["Riz", "12,00"],
      ["Sauce", "1 250,00"],
      ["Thon", "7,10"],
    ].map(([a, b], i) => [...line(a!, 50, 100 + i * 14), ...line(b!, 400 - b!.length * 5, 100 + i * 14)]);
    const [t] = items([rows]) as [Table];
    expect(t.kind).toBe("table");
    expect(t.borders).toBe(false);
    expect(t.rows.map((r) => r.cells.map((c) => textOf(c.content[0] as Para)))).toEqual([
      ["Riz", "12,00"],
      ["Sauce", "1 250,00"],
      ["Thon", "7,10"],
    ]);
    expect(t.rows.map((r) => (r.cells[1]!.content[0] as Para).align)).toEqual(["right", "right", "right"]);
    const prose = [0, 1, 2].flatMap((i) => [
      ...line("Les commerçants du quartier se retrouvent", 50, 100 + i * 12),
      ...line("chaque premier mardi du mois en salle", 320, 100 + i * 12),
    ]);
    expect(looseTables(prose, 545)).toEqual([]);
  });
  it("aucun mot perdu, même loin de tout", () => {
    const got = items([[line("Seul", 300, 700)], [line("Haut", 50, 50)]]);
    expect(got.map((i) => textOf(i as Para)).sort()).toEqual(["Haut", "Seul"]);
  });
});

describe("écriture du fichier Word", () => {
  const para = (text: string, link?: string): Para => ({
    ...{ kind: "para", align: "left", line: 12, before: 0, left: 0, right: 0, first: 0, title: 0, shade: null },
    runs: [{ text, bold: false, italic: false, size: 10, font: "Arial", color: "000000", ...(link ? { link } : {}) }],
  });
  const files = (list: Para[][], paper: string | null = null) => {
    const z = unzipSync(
      docx(
        [{ w: 595, h: 842, margin: { top: 30, right: 30, bottom: 30, left: 30 }, pages: list }],
        "Essai & co",
        paper,
      ),
    );
    return Object.fromEntries(Object.entries(z).map(([k, v]) => [k, strFromU8(v)]));
  };
  it("texte échappé, caractères interdits retirés, liens dangereux ignorés", () => {
    const f = files([
      [para('a < b & "c"\u0002'), para("site", "https://a.fr/?x=1&y=2"), para("piège", "file:///etc/passwd")],
    ]);
    expect(f["word/document.xml"]).toContain("a &lt; b &amp; &quot;c&quot;</w:t>");
    expect(f["word/_rels/document.xml.rels"]).toContain('Target="https://a.fr/?x=1&amp;y=2"');
    expect(f["word/_rels/document.xml.rels"]).not.toContain("passwd");
    expect(f["docProps/core.xml"]).toContain("Essai &amp; co");
  });
  it("une page du PDF, une page du document ; la couleur du papier est celle du document", () => {
    const f = files([[para("un")], [], [para("trois")]], "fdf3e0");
    expect(f["word/document.xml"]!.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
    expect(f["word/document.xml"]).toContain('<w:background w:color="fdf3e0"/>');
    expect(f["word/_rels/document.xml.rels"]).toContain("settings.xml");
    expect(files([[para("un")]])["word/settings.xml"]).toBeUndefined();
  });
});
