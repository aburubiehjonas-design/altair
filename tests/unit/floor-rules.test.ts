import { describe, expect, it } from "vitest";
import {
  boundingBox,
  capacity,
  defaultItem,
  duplicateLabels,
  insideRoom,
  nextTableLabel,
  normRotation,
  overlappingTables,
  snap,
} from "@/lib/floor/rules";

const t = (key: string, x: number, y: number, extra: object = {}) => ({
  key,
  kind: "table" as const,
  shape: "square" as const,
  label: key,
  seats: 2,
  x,
  y,
  w: 80,
  h: 80,
  rotation: 0,
  ...extra,
});

describe("plan de salle : règles", () => {
  it("numéro libre proposé : le plus petit entier non pris, sans tenir compte des numéros texte", () => {
    expect(nextTableLabel([])).toBe("1");
    expect(nextTableLabel(["1", "2", "4", "T5", null])).toBe("3");
    expect(nextTableLabel([" 1 ", "2"])).toBe("3");
  });
  it("doublons de numéros détectés sans tenir compte des majuscules et des espaces", () => {
    expect(
      duplicateLabels([
        { kind: "table", label: "T4" },
        { kind: "table", label: " t4" },
        { kind: "table", label: "5" },
        { kind: "zone", label: "5" },
      ]),
    ).toEqual(["T4"]);
    expect(
      duplicateLabels([
        { kind: "table", label: "1" },
        { kind: "table", label: "2" },
      ]),
    ).toEqual([]);
  });
  it("capacité : tables et couverts, la structure ne compte pas", () => {
    expect(
      capacity([
        { kind: "table", seats: 4 },
        { kind: "table", seats: 2 },
        { kind: "bar", seats: null },
      ]),
    ).toEqual({ tables: 2, seats: 6 });
  });
  it("rotation normalisée et aimantation à 5 cm", () => {
    expect(normRotation(-15)).toBe(345);
    expect(normRotation(720)).toBe(0);
    expect(normRotation(359.6)).toBe(0);
    expect(snap(123)).toBe(125);
    expect(snap(121)).toBe(120);
  });
  it("tailles par défaut : carrée = côtés égaux, rectangulaire plus longue que large", () => {
    const sq = defaultItem("table", "square"),
      rect = defaultItem("table", "rect");
    expect(sq.w).toBe(sq.h);
    expect(rect.w).toBeGreaterThan(rect.h);
    expect(defaultItem("zone").color).toBeTruthy();
  });
  it("chevauchement de tables, y compris après rotation", () => {
    expect([...overlappingTables([t("1", 100, 100), t("2", 170, 100), t("3", 400, 400)])].sort()).toEqual(["1", "2"]);
    expect(overlappingTables([t("1", 100, 100), t("2", 181, 100)]).size).toBe(0);
    // Une table de 200 × 20 tournée à 90° occupe la verticale.
    const b = boundingBox({ kind: "table", shape: "rect", x: 0, y: 0, w: 200, h: 20, rotation: 90 });
    expect(Math.round(b.maxY)).toBe(100);
    expect(Math.round(b.maxX)).toBe(10);
  });
  it("un élément est dans la salle si son centre y est", () => {
    expect(insideRoom({ x: 0, y: 800 }, { widthCm: 1200, heightCm: 800 })).toBe(true);
    expect(insideRoom({ x: 1201, y: 10 }, { widthCm: 1200, heightCm: 800 })).toBe(false);
  });
});
