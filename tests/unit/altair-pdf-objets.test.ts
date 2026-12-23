import { describe, expect, it } from "vitest";
import { withoutLine } from "@/lib/pdf-engine/qc";
import { onlyLinesGone } from "@/lib/pdf-engine/text-remove";
import { parseEdits, toPdfPoint } from "@/lib/pdf-engine/annotate";
import {
  containBox,
  invert,
  mul,
  scanPlacements,
  scanShows,
  toShownPoint,
  type Matrix,
} from "@/lib/pdf-engine/page-objects";

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("contenu d'une page", () => {
  it("retrouve chaque image posée, avec son repère et son découpage", () => {
    const s = "q 2 0 0 2 10 20 cm q 50 0 0 50 1 1 cm /Im1 Do Q 0 0 5 5 re W n /Im2 Do Q\n/Im3 Do";
    const { items, depth } = scanPlacements(bytes(s));
    expect(items.map((i) => [i.name, i.clipped])).toEqual([
      ["Im1", false],
      ["Im2", true],
      ["Im3", false],
    ]);
    near(items[0]!.ctm, [100, 0, 0, 100, 12, 22]);
    near(items[2]!.ctm, [1, 0, 0, 1, 0, 0]);
    expect(s.slice(items[1]!.start, items[1]!.end)).toBe("/Im2 Do");
    expect(depth).toBe(0);
  });
  it("ne se laisse pas tromper par un texte, un commentaire ou une image écrite dans le contenu", () => {
    const s =
      "BT (faux /A Do \\) (encore) /B Do) Tj <2F43> Tj ET % /D Do\n/P <</MCID 0>> BDC EMC q BI /W 1 /H 1 ID \x01 /E Do xEI Q EI Q q /Vrai Do";
    const { items, depth } = scanPlacements(bytes(s));
    expect(items.map((i) => i.name)).toEqual(["Vrai"]);
    expect(depth).toBe(1);
  });
  it("repères : composition, inverse, image écrasée", () => {
    const m: Matrix = [2, 1, -1, 3, 5, 7];
    near(mul(m, invert(m)!), [1, 0, 0, 1, 0, 0]);
    expect(invert([1, 2, 2, 4, 0, 0])).toBeNull();
  });
  it("point affiché et point du PDF : aller-retour exact pour chaque rotation", () => {
    const box = { x: 10, y: 20, width: 300, height: 500 };
    for (const rot of [0, 90, 180, 270]) {
      const p = toPdfPoint(0.2, 0.7, box, rot);
      near(toShownPoint(p.x, p.y, box, rot), [0.2, 0.7]);
    }
  });
  it("une image remplacée garde ses proportions, centrée dans l'ancien cadre", () => {
    const b = containBox({ x: 0, y: 0, w: 0.5, h: 0.5 }, { width: 200, height: 100 }, { w: 100, h: 100 });
    near([b.x, b.y, b.w, b.h], [0, 0.125, 0.5, 0.25]);
  });
});

describe("ajouts envoyés par le navigateur", () => {
  const ok = [
    { t: "note", p: 1, x: 0.1, y: 0.1, c: "jaune", v: "À revoir" },
    { t: "image", p: 1, i: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    { t: "image-doc", p: 1, k: 2, x: -0.1, y: 0, w: 1.2, h: 1, d: true },
    { t: "champ", p: 1, n: "nom", v: "" },
  ];
  it("accepte notes, images et champs", () => {
    expect(parseEdits(JSON.stringify(ok), 1)).toEqual(ok);
  });
  it.each([
    { ...ok[0], v: "  " },
    { ...ok[0], c: "rose" },
    { ...ok[1], i: -1 },
    { ...ok[1], w: 2 },
    { ...ok[2], k: 1.5 },
    { ...ok[2], w: 0 },
    { ...ok[2], x: 1e9 },
    { ...ok[2], i: "0" },
    { ...ok[3], n: "" },
    { ...ok[3], v: 3 },
  ])("refuse %j", (bad) => {
    expect(() => parseEdits(JSON.stringify([bad]), 1)).toThrow(/incomplet/);
  });
});

describe("retirer une ligne", () => {
  it("départ de chaque texte : Td, TD, T*, Tm, apostrophe et repère de la page", () => {
    const s =
      "q 2 0 0 2 10 10 cm BT /F 1 Tf 5 5 Td (a) Tj (b) Tj 0 -3 TD [(c) -20 (d)] TJ T* (e) Tj (f) ' 1 0 0 1 50 60 Tm <41> Tj ET Q BT 7 8 Td (g) Tj ET";
    const shows = scanShows(bytes(s));
    expect(shows.map((t) => [t.x, t.y])).toEqual([
      [20, 20],
      [20, 20],
      [20, 14],
      [20, 8],
      [20, 2],
      [110, 130],
      [7, 8],
    ]);
    expect(s.slice(shows[2]!.start, shows[2]!.end)).toBe("[(c) -20 (d)] TJ");
    expect(shows.map((t) => t.leave)).toEqual(["", "", "", "", "T*", "", ""]);
  });
  it("retrait accepté seulement si tous les autres mots sont restés à leur place", () => {
    const w = (text: string, x0: number, y0 = 0) => ({ text, x0, y0, x1: x0 + 5, y1: y0 + 5 });
    const before = [w("a", 0), w("b", 10), w("c", 0, 20)];
    const gone = (x: { y0: number }) => x.y0 === 20;
    expect(onlyLinesGone(before, [w("b", 10), w("a", 0)], gone)).toBe(true);
    expect(onlyLinesGone(before, [w("a", 0), w("b", 12)], gone)).toBe(false);
    expect(onlyLinesGone(before, [w("a", 0)], gone)).toBe(false);
    expect(onlyLinesGone(before, before, gone)).toBe(false);
    expect(onlyLinesGone(before, before, () => false)).toBe(false);
  });
  it("contrôle qualité : la ligne retirée exprès n'est pas une perte, une seule fois", () => {
    expect(withoutLine("Riz 4,00\nRiz  4,00\nPain 1,00", "Riz 4,00").match(/4,00/g)).toHaveLength(1);
    expect(withoutLine("Riz\nPain\n4,00 (x)", "Riz 4,00").split(/\s+/).filter(Boolean)).toEqual(["Pain", "(x)"]);
    expect(withoutLine("Total 14,00", "4,00")).toBe("Total 14,00");
  });
});
