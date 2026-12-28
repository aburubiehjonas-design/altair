import { fontOf } from "@/lib/pdf-engine/font-names";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docx, safeLink, type Para, type Table } from "@/lib/pdf-engine/docx";
import { findDrawings } from "@/lib/pdf-engine/drawings";
import type { PlacedWord } from "@/lib/pdf-engine/rows";
import { scanLayout } from "@/lib/pdf-engine/scan-words";
import { turnOf } from "@/lib/pdf-engine/upright";
import { joinLines, looseTables, parseLayout, parseStyles, type WordPage } from "@/lib/pdf-engine/word-layout";
import { pageItems } from "@/lib/pdf-engine/word-page";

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
  it("affiche : Word s'arrête à 22 pouces, tout est réduit d'autant", () => {
    const z = unzipSync(
      docx([{ w: 1584, h: 3168, margin: { top: 30, right: 30, bottom: 30, left: 30 }, pages: [[para("A")]] }], "t"),
    );
    const xml = strFromU8(z["word/document.xml"]!);
    expect(xml).toContain('<w:pgSz w:w="15840" w:h="31680"/>');
    expect(xml).toContain('<w:sz w:val="10"/>');
  });
  it("une page du PDF, une page du document ; la couleur du papier est celle du document", () => {
    const f = files([[para("un")], [], [para("trois")]], "fdf3e0");
    expect(f["word/document.xml"]!.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
    expect(f["word/document.xml"]).toContain('<w:background w:color="fdf3e0"/>');
    expect(f["word/_rels/document.xml.rels"]).toContain("settings.xml");
    expect(files([[para("un")]])["word/settings.xml"]).toBeUndefined();
  });
});

describe("PDF en Word : dessins d'une page", () => {
  /** Page blanche de 400 × 400 à un point par point, où `paint` pose des rectangles de couleur. */
  const raster = (rects: [number, number, number, number, number][]) => {
    const data = new Uint8Array(400 * 400 * 3).fill(255);
    for (const [x0, y0, x1, y1, color] of rects)
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) data.set([color >> 16, (color >> 8) & 255, color & 255], (y * 400 + x) * 3);
    return { width: 400, height: 400, per: 3 as const, data };
  };
  const look = (rects: Parameters<typeof raster>[0], lines: PlacedWord[][], rules = undefined as never) =>
    findDrawings(raster(rects), 1, lines, rules, [], null);
  it("deux formes voisines font un dessin ; un filet et une puce n'en sont pas", () => {
    const { drawings } = look(
      [
        [50, 50, 80, 80, 0xcc0000],
        [84, 50, 100, 90, 0x0000cc],
        [20, 200, 380, 201, 0],
        [20, 300, 25, 305, 0],
      ],
      [],
    );
    expect(drawings).toHaveLength(1);
    expect(drawings[0]!.x0).toBeLessThanOrEqual(50);
    expect(drawings[0]!.x1).toBeGreaterThanOrEqual(100);
  });
  it("un bandeau de couleur garde son texte, le logo posé dessus est repris", () => {
    const { drawings, panels } = look(
      [
        [20, 20, 380, 70, 0x123a6b],
        [40, 30, 60, 60, 0xf4c20d],
      ],
      [line("Fiche technique", 80, 40)],
    );
    expect(panels).toMatchObject([{ shade: "123a6b", framed: false }]);
    expect(drawings).toHaveLength(1);
    expect(drawings[0]!.x1).toBeLessThan(75);
  });
  it("un décor sous une vraie phrase est laissé : le texte prime", () => {
    const words = line("Une phrase bien trop longue pour une étiquette de graphique", 60, 100);
    expect(
      look(
        [
          [50, 80, 130, 130, 0xcc0000],
          [180, 60, 300, 160, 0x00aa00],
          [120, 90, 200, 95, 0xcc0000],
        ],
        [words],
      ).drawings,
    ).toEqual([]);
  });
});

describe("PDF en Word : mots d'un scan", () => {
  const word = (text: string, line: number, x: number, y: number, w: number, h: number, conf = 95) => ({
    text,
    conf,
    page: 1,
    line,
    box: { x, y, w, h },
  });
  it("taches écartées, puce rétablie, milliers réunis, texte blanc sur fond foncé", () => {
    const { blocks, zones } = scanLayout(
      [
        word("¢", 1, 100, 100, 20, 20),
        word("Total", 1, 140, 100, 100, 30),
        word("11", 1, 400, 100, 34, 30),
        word("610,60", 1, 458, 100, 150, 30),
        word("~", 2, 0, 900, 40, 5),
        word("xx", 3, 0, 1000, 40, 30, 5),
      ],
      0.24,
      () => ({ color: "ffffff", stem: 0.7 }),
    );
    expect(blocks).toHaveLength(1);
    const row = blocks[0]![0]!;
    expect(row.map((w) => w.text)).toEqual(["•", "Total", "11", "610,60"]);
    expect(row[3]!.x0 - row[2]!.x1).toBeLessThan(3);
    expect(zones[0]!.style.color).toBe("ffffff");
  });

  it("titre en gras et montant ordinaire d'une même ligne : deux styles", () => {
    const { zones } = scanLayout(
      [word("Total", 1, 100, 100, 100, 30), word("342,00", 1, 700, 100, 120, 30)],
      0.24,
      (b) => (b.x0 < 100 ? { color: "103868", stem: 1.4 } : { color: "000000", stem: 0.8 }),
    );
    expect(zones.map((z) => [z.style.bold, z.style.color])).toEqual([
      [true, "103868"],
      [false, "000000"],
    ]);
  });
});
