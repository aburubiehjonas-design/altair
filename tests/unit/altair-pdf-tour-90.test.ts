import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isBackdrop, withoutBackdrop } from "@/lib/pdf-engine/backdrop";
import { docx, type Backdrop, type Section } from "@/lib/pdf-engine/docx";
import { garbledNote } from "@/lib/pdf-engine/helpers";
import type { OcrWord } from "@/lib/pdf-engine/helpers";
import type { Raster } from "@/lib/pdf-engine/page-raster";
import { garble } from "@/lib/pdf-engine/parse";
import { certainWords, readWords } from "@/lib/pdf-engine/scan-words";
import { fadesOut } from "@/lib/pdf-engine/word";

describe("texte aux signes sans sens", () => {
  it("reconnaît une police qui ne dit pas quelles lettres elle dessine", () => {
    expect(garble("$FWH\u0003GX\u0003SULQWHPSV\u0003HW\u0003$QLNL")).toBe("all");
    expect(
      garble(
        "\uE012\uE013\uE014\uE015 \uE016\uE017\uE018 \uE019\uE01A\uE01B \uE01C\uE01D\uE01E\uE01F \uE020\uE021\uE022\uE023 \uE024\uE025\uE026\uE027",
      ),
    ).toBe("all");
    expect(garble("\uFFFD\uFFFD\uFFFD total 12,50 € facture")).toBe("all");
  });

  it("laisse un texte ordinaire, ses puces et ses pictogrammes", () => {
    expect(garble("Facture n° 12\n\tTotal TTC : 1 234,50 €\r\n\fPage 2")).toBeNull();
    expect(garble("\uF0B7 Farine\n\uF0B7 Beurre\n\uF0B7 Sucre glace\n\uF0B7 Œufs")).toBeNull();
    expect(garble("請求書 合計 金額 الفاتورة رقم المبلغ חשבונית סכום")).toBeNull();
    expect(garble("\u0003\u0004")).toBeNull();
    expect(garble("")).toBeNull();
  });

  it("signale quelques passages seulement, sans relire la page", () => {
    const text = "Il aime se promener au bord de la rivière et cueillir des fleurs. ".repeat(12);
    expect(
      garble(`${text} BGD\u0003QHFT@QC@\u0003HK\u0003BNMBDSSN\u0003CH\u0003RNBHDS\u0003ODQ\u0003KD\u0003RTD`),
    ).toBe("some");
    // Signes isolés d'une formule, cases à cocher d'un formulaire.
    expect(garble(`${text} ${"\u0002 x \u0004 + ".repeat(6)} ${"\u007F".repeat(30)}`)).toBeNull();
  });

  it("dit ce qui a été lu dans l'image et ce qui ne l'a pas été", () => {
    const pages = (garbledPages: number[], oddPages: number[] = []) => ({ garbledPages, oddPages });
    expect(garbledNote(pages([]))).toEqual([]);
    expect(garbledNote(pages([2]))).toHaveLength(1);
    expect(garbledNote(pages([], [3, 5])).join(" ")).toContain("pages 3 et 5");
    expect(garbledNote(pages([1, 2]), new Set([2])).join(" ")).toMatch(
      /lues dans l'image par OCR.*texte repris y est illisible/,
    );
  });
});

describe("mot peu reconnu dans une ligne bien lue", () => {
  const line = (list: [string, number, number?][], n = 1): OcrWord[] => {
    let x = 0;
    return list.map(([text, conf, h = 20]) => {
      const w = text.length * 10;
      x += w + 8;
      return { text, conf, page: 1, line: n, box: { x: x - w, y: 100 * n, w, h } } as OcrWord;
    });
  };
  const texts = (l: OcrWord[]) => l.map((w) => w.text).join(" ");

  it("garde le mot : la phrase n'est plus trouée", () => {
    const words = line([
      ["remonte", 95],
      ["la", 90],
      ["surface", 94],
      ["de", 95],
      ["l'océan,", 7],
      ["signe", 93],
      ["que", 92],
    ]);
    expect(texts(readWords(words))).toBe("remonte la surface de l'océan, signe que");
    expect(certainWords(words)).toHaveLength(7);
  });

  it("écarte toujours une tache, un trait et une ligne mal lue", () => {
    const good: [string, number][] = [
      ["remonte", 95],
      ["la", 90],
      ["surface", 94],
      ["calme", 95],
      ["encore", 95],
    ];
    expect(texts(readWords(line([...good, ["logo", 5, 60]])))).toBe("remonte la surface calme encore");
    expect(texts(readWords(line([...good, ["|", 5]])))).toBe("remonte la surface calme encore");
    expect(
      texts(
        readWords(
          line([
            ["remonte", 95],
            ["xq", 5],
            ["zz", 8],
          ]),
        ),
      ),
    ).toBe("remonte");
  });
});

describe("fond d'une page repris derrière le texte", () => {
  const [W, H] = [100, 100];
  /** Papier blanc, puis des rectangles [x0, y0, x1, y1, gris]. */
  const paint = (...spots: [number, number, number, number, number][]): Raster => {
    const data = new Uint8Array(W * H * 3).fill(255);
    for (const [x0, y0, x1, y1, v] of spots)
      for (let y = y0; y < y1; y++) data.fill(v, (y * W + x0) * 3, (y * W + x1) * 3);
    return { width: W, height: H, per: 3, data } as Raster;
  };
  const frame: [number, number, number, number, number][] = [
    [2, 2, 98, 5, 90],
    [2, 95, 98, 98, 90],
  ];
  const word = { x0: 30, y0: 40, x1: 60, y1: 50 };
  const ink: [number, number, number, number, number] = [32, 42, 58, 48, 0];

  it("reconnaît le décor sur lequel le texte se voit", () => {
    expect(isBackdrop(paint(...frame, ink), paint(...frame), 1, [word], [])).toBe(true);
  });

  it("laisse un texte caché dans l'image, un voile par-dessus, un fond uni et une page sans mot", () => {
    expect(isBackdrop(paint(...frame, ink), paint(...frame, ink), 1, [word], [])).toBe(false);
    expect(isBackdrop(paint([0, 0, 100, 60, 180], ink), paint(...frame), 1, [word], [])).toBe(false);
    expect(isBackdrop(paint(ink), paint(), 1, [word], [])).toBe(false);
    expect(isBackdrop(paint(...frame), paint(...frame), 1, [], [])).toBe(false);
  });

  it("efface le fond pour chercher tableaux et dessins", () => {
    const seen = withoutBackdrop(paint(...frame, ink), paint(...frame));
    expect(Buffer.from(seen.data).equals(Buffer.from(paint(ink).data))).toBe(true);
    const page = paint(ink);
    expect(withoutBackdrop(page, undefined)).toBe(page);
  });

  it("distingue une ombre floue de la boîte d'un schéma", () => {
    const at = { x: 0.2, y: 0.3, w: 0.5, h: 0.3 };
    expect(fadesOut(paint([35, 40, 60, 50, 120]), at)).toBe(true);
    expect(fadesOut(paint([20, 30, 71, 61, 120]), at)).toBe(false);
  });

  const back = (n: number): Backdrop => ({ bytes: new Uint8Array([n, n]), ext: "png" });
  const section = (backs: Section["backs"]): Section => ({
    w: 595,
    h: 842,
    margin: { top: 30, right: 30, bottom: 30, left: 30 },
    pages: [[], []],
    backs,
  });
  const parts = (s: Section) => {
    const files = unzipSync(docx([s], "Menu"));
    const read = (n: string) => (files[n] ? strFromU8(files[n]) : "");
    return { body: read("word/document.xml"), head: read("word/header1.xml") };
  };

  it("écrit un fond commun dans l'en-tête, et des fonds différents page par page", () => {
    const one = parts(section([back(1)]));
    expect(one.head.match(/behindDoc="1"/g)).toHaveLength(1);
    expect(one.body).not.toContain("behindDoc");
    const two = parts(section([back(1), back(2)]));
    expect(two.head).toBe("");
    expect(two.body.match(/behindDoc="1"/g)).toHaveLength(2);
    expect(two.body.match(/pageBreakBefore/g)).toHaveLength(1);
    expect(parts(section(undefined)).body).not.toContain("behindDoc");
  });
});
