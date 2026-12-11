/** Ma carte, éditeur libre (v0.332) : déplacement libre, style d'un texte, traits et rectangles, relecture, PDF. */
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { cardLayoutSchema, cleanLayout, current, drawOps, emptyLayout, parseLayout, styledFont, type CardLayout } from "@/lib/carte/layout";
import { cardPdf } from "@/lib/carte/pdf-write";
import type { CardItem } from "@/lib/carte/rules";

const F = { serif: false, bold: false, italic: false, ref: "ABCDEF+Alice-Regular" };
const A: CardItem = { id: "p1-0", page: 1, x: 40, y: 100, w: 80, size: 12, font: F, color: "#222222", bg: "#ffffff", text: "Soupe du jour" };
const B: CardItem = { id: "p1-1", page: 1, x: 300, y: 100, w: 30, size: 12, font: F, color: "#222222", bg: "#ffffff", text: "9 €" };
const ADDED: CardItem = { ...A, id: "p1-100000", x: 50, y: 300, text: "Nouveau plat" };

describe("éditeur libre : mise en page", () => {
  it("déplacement horizontal et vertical : ancien texte masqué, texte réécrit à la nouvelle place", () => {
    const l: CardLayout = { ...emptyLayout(), moves: { "p1-0": 20 }, dx: { "p1-0": 15 } };
    const ops = drawOps([A, B], {}, l);
    expect(ops.masks).toHaveLength(1);
    expect(ops.masks[0]!.x).toBeLessThan(40);
    expect(ops.texts).toEqual([expect.objectContaining({ id: "p1-0", x: 55, y: 120, size: 12, state: "moved" })]);
    expect(current(A, {}, l)).toMatchObject({ x: 55, y: 120 });
  });

  it("style d'un texte d'origine : taille, couleur, gras (police standard), sans changer le texte", () => {
    const l: CardLayout = { ...emptyLayout(), style: { "p1-1": { size: 18, color: "#c42f33", bold: true } } };
    const [t] = drawOps([A, B], {}, l).texts;
    expect(t).toMatchObject({ id: "p1-1", size: 18, color: "#c42f33", text: "9 €", state: "edited" });
    expect(t!.font).toEqual({ serif: false, bold: true, italic: false });
    // Taille ou couleur seules : la police d'origine est gardée.
    expect(styledFont(A, { ...emptyLayout(), style: { "p1-0": { size: 20 } } })).toBe(A.font);
  });

  it("traits et rectangles : dessinés tels quels ; relecture et nettoyage", () => {
    const shapes = [{ id: "s1-200000", page: 1, kind: "rect" as const, x: 10, y: 20, w: 100, h: 30, color: "#ffffff" }, { id: "s1-200001", page: 1, kind: "trait" as const, x: 40, y: 200, w: 300, h: 1, color: "#000000" }];
    const l: CardLayout = { ...emptyLayout(), added: [ADDED], shapes, dx: { "p1-0": 0, "p1-100000": 5, "p1-9": 3 }, style: { "p1-0": {}, "p1-1": { italic: true } } };
    expect(drawOps([A, B], {}, l).shapes).toEqual(shapes);
    const c = cleanLayout([A, B], l);
    expect(c.dx).toBeUndefined(); // 0, texte ajouté (déplacé par x/y) et texte inconnu : retirés
    expect(c.style).toEqual({ "p1-1": { italic: true } });
    expect(parseLayout(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(parseLayout({ moves: {}, added: [] })).toEqual(emptyLayout());
    expect(cardLayoutSchema.safeParse({ ...c, shapes: [{ ...shapes[0], color: "rouge" }] }).success).toBe(false);
    expect(cardLayoutSchema.safeParse({ ...c, shapes: Array.from({ length: 101 }, (_, i) => ({ ...shapes[1], id: `s1-${200000 + i}` })) }).success).toBe(false);
  });

  it("PDF : formes et textes déplacés écrits par-dessus la page d'origine", async () => {
    const src = await PDFDocument.create();
    src.addPage([420, 595]);
    const original = await src.save();
    const l: CardLayout = { ...emptyLayout(), moves: { "p1-0": 10 }, dx: { "p1-0": 30 }, style: { "p1-1": { bold: true, size: 14 } },
      shapes: [{ id: "s1-200000", page: 1, kind: "trait", x: 40, y: 200, w: 300, h: 1, color: "#000000" }] };
    const out = await cardPdf(original, [{ n: 1, ox: 0, top: 595, rotate: 0 }], [A, B], {}, "Carte", l);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(1);
    expect(out.byteLength).toBeGreaterThan(original.byteLength);
  });
});
