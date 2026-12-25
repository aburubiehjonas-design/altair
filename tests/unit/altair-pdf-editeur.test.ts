import { describe, expect, it } from "vitest";
import {
  boxOf,
  checkboxSize,
  fitEdit,
  isMovable,
  moveBox,
  nearestLine,
  newImageBox,
  packImages,
  sizeBox,
  type Movable,
} from "@/app/(app)/altair-pdf/editor-items";
import { LIMIT, change, redo, startHistory, undo } from "@/app/(app)/altair-pdf/history";
import type { Edit } from "@/lib/pdf-engine/annotate";

const A4 = { widthPt: 600, heightPt: 800 };
const measure = (l: string) => l.length * 0.5;
const text: Movable = { t: "texte", p: 1, x: 0.1, y: 0.2, s: 12, c: "noir", v: "abcd\nab" };

describe("annuler et rétablir", () => {
  it("revient en arrière, repart en avant, et oublie l'avenir après un nouvel ajout", () => {
    let h = startHistory(0);
    for (const v of [1, 2, 3]) h = change(h, v);
    h = undo(undo(h));
    expect(h.now).toBe(1);
    expect(redo(h).now).toBe(2);
    h = change(h, 9);
    expect(redo(h)).toBe(h);
    expect(undo(undo(undo(h))).now).toBe(0);
  });
  it("une frappe continue s'annule d'un coup, deux champs séparément", () => {
    let h = startHistory("");
    for (const v of ["a", "ab", "abc"]) h = change(h, v, "champ:nom");
    h = change(h, "abc+x", "champ:ville");
    expect(undo(h).now).toBe("abc");
    expect(undo(undo(h)).now).toBe("");
    // Après un « annuler », la même frappe ouvre une nouvelle étape.
    expect(undo(change(undo(h), "abcd", "champ:nom")).now).toBe("abc");
  });
  it("mémoire bornée, rien à annuler sans changement", () => {
    let h = startHistory(0);
    expect(undo(h)).toBe(h);
    expect(change(h, 0)).toBe(h);
    for (let i = 1; i <= LIMIT + 50; i++) h = change(h, i);
    expect(h.past.length).toBe(LIMIT);
  });
});

describe("placer un ajout", () => {
  it("cadre d'un texte, d'un dessin et d'une note", () => {
    const b = boxOf(text, A4, measure);
    expect([b.x, b.y]).toEqual([0.1, 0.2]);
    expect(b.w).toBeCloseTo(24 / 600);
    expect(b.h).toBeCloseTo(28.8 / 800);
    const pts: [number, number][][] = [[[0.2, 0.3]], [[0.4, 0.35]]];
    const d = boxOf({ t: "dessin", p: 1, c: "bleu", e: 1.5, pts }, A4, measure);
    expect([d.x, d.y, d.w, d.h].map((v) => Math.round(v * 100) / 100)).toEqual([0.2, 0.3, 0.2, 0.05]);
    expect(boxOf({ t: "note", p: 1, x: 0, y: 0, c: "jaune", v: "a" }, A4, measure).w).toBeCloseTo(22 / 600);
  });
  it("un déplacement ne sort pas de la page ; un fond plus grand que la page reste visible", () => {
    const b = { x: 0.5, y: 0.5, w: 0.2, h: 0.1 };
    expect(moveBox(b, 5, -5)).toEqual({ ...b, x: 0.8, y: 0 });
    const big = { x: -0.1, y: -0.1, w: 1.2, h: 1.2 };
    const m = moveBox(big, -9, 9);
    expect(m.x + m.w).toBeCloseTo(0.05);
    expect(m.y).toBeCloseTo(0.95);
  });
  it("taille : proportions gardées ou libres, jamais nulle ni hors de la page", () => {
    const b = { x: 0.5, y: 0.5, w: 0.2, h: 0.1 };
    const k = sizeBox(b, 0.2, 0, true);
    expect([k.w, k.h].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.4, 0.2]);
    const most = sizeBox(b, 9, 9, true);
    expect(most.x + most.w).toBeLessThanOrEqual(1.0001);
    expect(sizeBox(b, -9, -9, false)).toEqual({ ...b, w: 0.01, h: 0.01 });
    expect(sizeBox(b, -9, -9, true).h).toBeCloseTo(0.01);
  });
  it("l'ajout suit son cadre", () => {
    const from = boxOf(text, A4, measure);
    expect(fitEdit(text, from, { x: 0.3, y: 0.4, w: from.w * 2, h: from.h * 2 })).toMatchObject({
      x: 0.3,
      y: 0.4,
      s: 24,
    });
    const d: Movable = {
      t: "dessin",
      p: 1,
      c: "bleu",
      e: 1,
      pts: [
        [
          [0.2, 0.2],
          [0.4, 0.4],
        ],
      ],
    };
    const moved = fitEdit(d, boxOf(d, A4, measure), { x: 0.5, y: 0.5, w: 0.1, h: 0.4 });
    expect(moved.t === "dessin" && moved.pts[0]!.map((p) => p.map((v) => Math.round(v * 10) / 10))).toEqual([
      [0.5, 0.5],
      [0.6, 0.9],
    ]);
    const note: Movable = { t: "note", p: 1, x: 0, y: 0, c: "jaune", v: "a" };
    expect(fitEdit(note, { x: 0, y: 0, w: 1, h: 1 }, { x: 0.2, y: 0.3, w: 1, h: 1 })).toMatchObject({ x: 0.2, y: 0.3 });
    const box = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
    expect(fitEdit({ t: "image", p: 1, i: 0, x: 0, y: 0, w: 1, h: 1 }, box, box)).toMatchObject(box);
  });
  it("une image neuve : centrée, proportions gardées", () => {
    const b = newImageBox({ w: 200, h: 100 }, A4);
    expect((b.w * A4.widthPt) / (b.h * A4.heightPt)).toBeCloseTo(2);
    expect(b.x + b.w / 2).toBeCloseTo(0.5);
    expect(b.w).toBeCloseTo(0.4);
  });
});

describe("ligne sous le doigt", () => {
  it("la bonne ligne, même serrée ; la plus proche dans la marge ; rien au loin", () => {
    const lines = [0, 1, 2].map((n) => ({ n, x: 0.1, y: 0.1 + n * 0.02, w: 0.5, h: 0.015 }));
    expect(nearestLine(lines, [0.3, 0.125], A4, 14)?.n).toBe(1);
    expect(nearestLine(lines, [0.3, 0.139], A4, 14)?.n).toBe(2);
    expect(nearestLine(lines, [0.3, 0.095], A4, 14)?.n).toBe(0);
    expect(nearestLine(lines, [0.3, 0.6], A4, 14)).toBeNull();
  });
});

describe("case à cocher sous le doigt", () => {
  it("s'agrandit seulement jusqu'à la case voisine", () => {
    const box = (y: number, kind = "case") => ({ kind, x: 0.1, y, w: 0.02, h: 0.015 });
    const [a, b, t] = [box(0.1), box(0.12), box(0.105, "texte")];
    expect(checkboxSize(a, [a, b, t], A4)).toBeCloseTo(16);
    expect(checkboxSize(a, [a, t], A4)).toBe(200);
  });
});

describe("images envoyées", () => {
  it("seules celles encore utilisées partent, renumérotées", () => {
    const box = { x: 0, y: 0, w: 0.1, h: 0.1 };
    const edits: Edit[] = [
      { t: "image", p: 1, i: 2, ...box },
      { t: "image-doc", p: 1, k: 0, ...box },
      { t: "image-doc", p: 2, k: 1, i: 0, ...box },
      { t: "image", p: 3, i: 2, ...box },
    ];
    const out = packImages(edits, ["a", "b", "c"]);
    expect(out.images).toEqual(["c", "a"]);
    expect(out.edits.map((e) => ("i" in e ? e.i : null))).toEqual([0, null, 1, 0]);
    expect(edits.filter(isMovable)).toHaveLength(4);
  });
});
