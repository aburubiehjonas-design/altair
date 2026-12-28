import { describe, expect, it } from "vitest";
import { covered, inColumn, isClose } from "@/lib/pdf-engine/text-flow";

// Chantier 20, tour 95 : une ligne rallongée ne s'écrit plus par-dessus le prix posé plus loin.
const page = { w: 600, h: 800 };
const box = (x: number, w: number, y = 100, h = 12) => ({ x: x / 600, y: y / 800, w: w / 600, h: h / 800 });

describe("texte couvert par une ligne rallongée", () => {
  const dish = box(100, 60);
  const price = box(180, 20);
  const other = box(400, 30);
  const under = box(150, 60, 115);
  const lines = [other, under, price, dish];
  it("le premier texte de la même ligne, pas celui du dessous", () => {
    expect(covered([dish], 230 / 600, lines)).toBe(price);
    expect(covered([dish], 170 / 600, lines)).toBeNull();
    expect(covered([dish, price], 420 / 600, lines)).toBe(other);
  });
  it("un prix proche suit la ligne, une autre colonne garde sa place", () => {
    expect(isClose(dish, price, page)).toBe(true);
    expect(isClose(price, other, page)).toBe(false);
  });
  it("des prix alignés l'un sous l'autre forment une colonne, qui ne se pousse pas", () => {
    expect(inColumn(price, lines, page)).toBe(false);
    expect(inColumn(price, [...lines, box(180, 26, 125)], page)).toBe(true);
    expect(inColumn(price, [...lines, box(174, 26, 125)], page)).toBe(true);
    expect(inColumn(price, [...lines, box(180, 26, 300)], page)).toBe(false);
  });
});
