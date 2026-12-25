import { describe, expect, it } from "vitest";
import { unitCount } from "@/lib/format/quantite";

describe("unitCount", () => {
  it.each([
    ["48.0000", "bouteille", "48 bouteilles"],
    ["1", "pièce", "1 pièce"],
    ["2", "Carton", "2 cartons"],
    ["1.5", "botte", "1,5 botte"],
    ["3", "colis", "3 colis"],
    ["12", "kg", "12 kg"],
    ["2", "BIB", "2 BIB"],
    ["4", "L", "4 L"],
    ["4", null, "4"],
  ])("%s %s → %s", (q, u, out) => expect(unitCount(q, u)).toBe(out));
});
