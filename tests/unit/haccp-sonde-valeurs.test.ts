import { describe, expect, it } from "vitest";
import { parseSensorTemperature } from "@/lib/haccp/automation";

describe("valeurs envoyées par une sonde (HACCP, tour 185)", () => {
  it("accepte autant de décimales que la sonde en donne, au dixième", () => {
    const cas: [unknown, string][] = [
      ["3.4375", "3.4"],
      [3.0625, "3.1"],
      [3.4499999999999997, "3.4"],
      ["-18.0625", "-18.1"],
      ["\u221218,5625", "-18.6"],
      [3, "3.0"],
      ["3,0", "3.0"],
      ["3.4 °C", "3.4"],
    ];
    for (const [brut, lu] of cas) expect(parseSensorTemperature(brut, "4"), String(brut)).toBe(lu);
  });
  it("refuse la valeur d'une sonde débranchée ou qui redémarre, sur une enceinte froide seulement", () => {
    for (const brut of [85, "85.0", "85.0000", 125])
      expect(() => parseSensorTemperature(brut, "4")).toThrow(/débranchée/);
    for (const brut of [-127, "-127.00", 327.67])
      expect(() => parseSensorTemperature(brut, "4")).toThrow(/hors limites/);
    expect(parseSensorTemperature(85, null)).toBe("85.0");
    expect(parseSensorTemperature(85, "90")).toBe("85.0");
  });
  it("une vraie panne reste une mesure : un frigo à l'arrêt en plein été", () => {
    expect(parseSensorTemperature("41.8125", "4")).toBe("41.8");
  });
  it("reste illisible : vide, texte, objet", () => {
    for (const brut of [null, undefined, "", "abc", "1e3", {}, Number.NaN, "3.4.5"])
      expect(() => parseSensorTemperature(brut, "4"), String(brut)).toThrow();
  });
});
