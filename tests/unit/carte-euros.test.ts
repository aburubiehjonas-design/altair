import { describe, expect, it } from "vitest";
import { adjustPrice, bumpAllPrices, parseEuroChange, type CardItem } from "@/lib/carte/rules";

describe("Ma carte : changer les prix en euros (v0.281)", () => {
  it("lit le montant saisi", () => {
    expect(parseEuroChange("1")).toBe(100);
    expect(parseEuroChange("+2")).toBe(200);
    expect(parseEuroChange("-0,50")).toBe(-50);
    expect(parseEuroChange("−1 €")).toBe(-100);
    expect(parseEuroChange("1,5")).toBe(150);
    for (const v of ["0", "", "abc", "101", "1,234"]) expect(parseEuroChange(v)).toBeNull();
  });
  it("ajoute ou retire des euros dans le même format, jamais sous 0", () => {
    expect(adjustPrice("9,50 €", { euroCents: 100 }, "0.01")).toBe("10,50 €");
    expect(adjustPrice("12", { euroCents: 200 }, "0.01")).toBe("14");
    expect(adjustPrice("12€", { euroCents: -50 }, "0.01")).toBe("11,50€");
    expect(adjustPrice("2 €", { euroCents: -300 }, "0.01")).toBe("0 €");
    expect(adjustPrice("Burger", { euroCents: 100 }, "0.01")).toBeNull();
  });
  it("s'applique à tous les prix de la carte", () => {
    const base = { page: 1, x: 0, y: 0, w: 10, size: 10, font: { serif: false, bold: false, italic: false }, color: "#000000", bg: "#ffffff" };
    const items: CardItem[] = [{ ...base, id: "p1-1", text: "Burger" }, { ...base, id: "p1-2", text: "14 €" }, { ...base, id: "p1-3", text: "8,50" }];
    const r = bumpAllPrices(items, {}, { euroCents: 100 }, "0.01");
    expect(r).toEqual({ edits: { "p1-2": "15 €", "p1-3": "9,50" }, changed: 2 });
  });
});
