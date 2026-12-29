import { lineHeight, lineSize } from "@/lib/pdf-engine/text-edit";
import { describe, expect, it } from "vitest";
import { withoutLine } from "@/lib/pdf-engine/qc";
import { onlyLinesGone } from "@/lib/pdf-engine/text-remove";
import { parseEdits, toPdfPoint } from "@/lib/pdf-engine/annotate";
import {
  containBox,
  scanPlacements,
  scanShows,
  showWithout,
  stringBytes,
  toShownPoint,
} from "@/lib/pdf-engine/page-objects";
import { invert, mul, type Matrix } from "@/lib/pdf-engine/page-operators";
import { statesAt } from "@/lib/pdf-engine/page-state";

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("contenu d'une page", () => {
  it("retrouve chaque image posée, avec son repère et son découpage", () => {
    const s = "q 2 0 0 2 10 20 cm q 50 0 0 50 1 1 cm /Im1 Do Q 0 0 5 5 re W n /Im2 Do Q\n/Im3 Do";
    const { items, depth } = scanPlacements(bytes(s));
    expect(items.map((i) => [i.name, !!i.clip])).toEqual([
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

describe("réglages en place à un endroit de la page", () => {
  const at = (s: string) => statesAt(bytes(s), [s.indexOf("/Im")]).get(s.indexOf("/Im"));
  it("le repère, les couleurs et les découpages, sans ce qui a été refermé ou remplacé", () => {
    const s = "1 g 0 0 9 9 re W n q 2 0 0 2 0 0 cm 1 0 0 rg /Cs cs 0.5 sc 3 w 4 w q 9 w Q 1 1 2 2 re f /Im Do Q";
    const { open, look, flat, whole } = at(s)!;
    const words = (t: string) => t.split(/\s+/).join(" ").trim();
    expect(open).toBe(1);
    expect(words(flat)).toBe("0 0 9 9 re W n 1 g 2 0 0 2 0 0 cm /Cs cs 0.5 sc 4 w");
    expect(words(look)).toBe("1 g 2 0 0 2 0 0 cm /Cs cs 0.5 sc 4 w");
    expect(words(whole)).toBe("q 0 0 9 9 re W n 1 g q 2 0 0 2 0 0 cm /Cs cs 0.5 sc 4 w");
  });
  it("rien au milieu d'un texte, après une fermeture de trop, ou s'il y a trop de réglages", () => {
    expect(at("BT /F 9 Tf /Im Do ET")).toBeUndefined();
    expect(at("q Q Q /Im Do")).toBeUndefined();
    expect(at(`${"1 0 0 1 1 1 cm ".repeat(1000)} /Im Do`)).toBeUndefined();
  });
  it("cadre d'un découpage : exact pour un rectangle droit, signalé sinon", () => {
    const clip = (s: string) => scanPlacements(bytes(`${s} W n /Im Do`)).items[0]!.clip;
    expect(clip("2 0 0 2 10 0 cm 1 2 3 4 re")).toEqual({ x: 12, y: 4, w: 6, h: 8 });
    expect(clip("0 0 m 5 0 l 5 7 l 0 7 l h")).toEqual({ x: 0, y: 0, w: 5, h: 7 });
    expect(clip("0 0 m 5 1 l 5 7 l h")).toEqual({ x: 0, y: 0, w: 5, h: 7, odd: true });
    expect(clip("0 0 m 1 9 5 2 4 3 c h")).toEqual({ x: 0, y: 0, w: 5, h: 9, odd: true });
  });
  it("image écrite sur place : son début, sa fin, son repère et ses réglages", () => {
    const s = "q 5 0 0 5 1 1 cm BI /W 8 /H 1 /IM true /BPC 1 ID \x00 EI Q";
    const { items, inline } = scanPlacements(bytes(s));
    expect(items).toEqual([]);
    expect(inline.map((i) => [s.slice(i.start, i.end).slice(0, 2), s.slice(i.end), i.inline])).toEqual([
      ["BI", " Q", { mask: true }],
    ]);
    expect(scanPlacements(bytes("BI /W 1 /H 1 ID abc")).inline).toEqual([]);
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

describe("taille d'une ligne corrigée", () => {
  it("hauteur absente ou nulle : les valeurs de Poppler, comme pour le cadre de la ligne", () => {
    expect(lineHeight("BAAAAA+LiberationSerif", 0, 0)).toEqual({ ascent: 0.95, descent: 0.35 });
    expect(lineHeight("BAAAAA+LiberationSerif", 891, -216)).toEqual({ ascent: 0.891, descent: 0.216 });
    expect(lineHeight("Helvetica-Bold", null, null)).toEqual({ ascent: 0.718, descent: 0.207 });
  });
  it("une hauteur trompeuse ne change pas la taille lue", () => {
    expect(lineSize(14.3, 1.3, 11)).toBe(11);
    expect(lineSize(13.65, 1.3, 10.7)).toBe(10.5);
    expect(lineSize(14.3, 1, 11)).toBe(11);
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
    const all = (is: (x: { y0: number }) => boolean) => (x: { y0: number }) => ({
      share: is(x) ? 1 : 0,
      from: "debut" as const,
    });
    const gone = all((x) => x.y0 === 20);
    expect(onlyLinesGone(before, [w("b", 10), w("a", 0)], gone)).toBe(true);
    expect(onlyLinesGone(before, [w("a", 0), w("b", 12)], gone)).toBe(false);
    expect(onlyLinesGone(before, [w("a", 0)], gone)).toBe(false);
    expect(onlyLinesGone(before, before, gone)).toBe(false);
    expect(
      onlyLinesGone(
        before,
        before,
        all(() => false),
      ),
    ).toBe(false);
  });
  it("mot à cheval sur la ligne : juste ce qui dépasse doit rester", () => {
    const w = (text: string, x0: number, x1: number) => ({ text, x0, x1, y0: 0, y1: 10 });
    const before = [w("Maison", 0, 30), w("Modèle,", 34, 74), w("au", 80, 90)];
    const bold = (x: { x0: number }) => ({ share: x.x0 < 34 ? 1 : x.x0 < 80 ? 0.93 : 0, from: "debut" as const });
    expect(onlyLinesGone(before, [w(",", 71, 74), w("au", 80, 90)], bold)).toBe(true);
    expect(onlyLinesGone(before, [w("au", 80, 90)], bold)).toBe(false);
    expect(onlyLinesGone(before, [w("e,", 66, 74), w("x", 60, 62), w("au", 80, 90)], bold)).toBe(false);
  });
  it("une lettre retirée laisse exactement sa place, quels que soient l'écriture et l'espacement", () => {
    const fonts = () => ({
      bytes: 1 as const,
      map: new Map([
        [65, 500],
        [66, 600],
        [32, 250],
      ]),
      dflt: 1000,
    });
    const s = "BT /F 10 Tf 1 Tc 2 Tw 100 200 Td [(A\\102 ) -100 <4142>] TJ (A) Tj ET";
    const [one, two] = scanShows(bytes(s), fonts);
    // A : 5 + 1 ; B : 6 + 1 ; espace : 2,5 + 1 + 2 ; écart : 1 ; puis A et B.
    expect(two!.x).toBeCloseTo(100 + 6 + 7 + 5.5 + 1 + 6 + 7, 6);
    const glyphs = one!.parts!.filter((p) => "hex" in p);
    expect(glyphs.map((g) => g.hex)).toEqual(["41", "42", "20", "41", "42"]);
    const text = `BT /F 10 Tf 1 Tc 2 Tw 100 200 Td ${showWithout(one!.parts!, new Set([glyphs[1], glyphs[3]]))} (A) Tj ET`;
    expect(text).toContain("[<41> -700 <20> -700 <42>] TJ");
    expect(scanShows(bytes(text), fonts)[1]!.x).toBeCloseTo(two!.x, 6);
  });
  it("textes d'un contenu : parenthèses, codes octaux, retours à la ligne, hexadécimal impair", () => {
    const read = (t: string) => String.fromCharCode(...stringBytes(bytes(t), 0));
    expect(read("(a(b)c\\)d)z")).toBe("a(b)c)d");
    expect(read("(\\101\\7x\\n)")).toBe("A\u0007x\n");
    expect(read("(a\\\r\nb)")).toBe("ab");
    expect(read("<41 4>")).toBe("A@");
  });
  it("contrôle qualité : la ligne retirée exprès n'est pas une perte, une seule fois", () => {
    expect(withoutLine("Riz 4,00\nRiz  4,00\nPain 1,00", "Riz 4,00").match(/4,00/g)).toHaveLength(1);
    expect(withoutLine("Riz\nPain\n4,00 (x)", "Riz 4,00").split(/\s+/).filter(Boolean)).toEqual(["Pain", "(x)"]);
    expect(withoutLine("Total 14,00", "4,00")).toBe("Total 14,00");
  });
});
