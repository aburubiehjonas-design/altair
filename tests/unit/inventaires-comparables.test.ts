import { describe, expect, it } from "vitest";
import { countedOnce, firstNames, inventoryPair } from "@/lib/purchasing/inventory-pair";

const inv = (id: string, establishmentId: string, countDate: string) => ({ id, establishmentId, countDate });
const line = (itemId: string, quantity: string) => ({ name: itemId, line: { itemId, quantity } });

describe("consommation entre deux inventaires : lesquels comparer (tour 119)", () => {
  const list = [inv("b2", "B", "2026-12-20"), inv("a2", "A", "2026-12-15"), inv("a1", "A", "2026-11-30")];
  it("propose deux inventaires du même restaurant", () => {
    expect(inventoryPair(list)).toEqual({ closing: "a2", opening: "a1" });
    expect(inventoryPair([list[0]!, list[1]!])).toEqual({ closing: undefined, opening: undefined });
  });
  it("garde ce que la personne a choisi et complète le reste", () => {
    expect(inventoryPair(list, { closing: "b2", opening: "a1" })).toEqual({ closing: "b2", opening: "a1" });
    expect(inventoryPair(list, { closing: "a2" })).toEqual({ closing: "a2", opening: "a1" });
    expect(inventoryPair(list, { opening: "a1" })).toEqual({ closing: "a2", opening: "a1" });
  });
});

describe("produits comptés dans un seul des deux inventaires (tour 119)", () => {
  it("les signale, sauf ceux comptés à zéro", () => {
    expect(
      countedOnce(
        [line("beurre", "2.000"), line("farine", "1"), line("sel", "0.000")],
        [line("beurre", "1"), line("vin", "0.5"), line("lait", "0")],
      ),
    ).toEqual({ onlyOpening: ["farine"], onlyClosing: ["vin"] });
  });
  it("nomme les premiers puis compte les autres", () => {
    expect(firstNames(["a"])).toBe("a");
    expect(firstNames(["a", "b", "c", "d"])).toBe("a, b, c et d");
    expect(firstNames(["a", "b", "c", "d", "e"])).toBe("a, b, c et 2 autres");
  });
});
