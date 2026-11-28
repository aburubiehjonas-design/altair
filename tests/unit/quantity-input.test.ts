import { describe, expect, it } from "vitest";
import { frNum, isNum, normNum, packTotal, splitPacks, stepValue } from "@/lib/ui/quantity-input";

describe("saisie de quantités (boutons − / +)", () => {
  it("accepte la virgule et les espaces", () => {
    expect(normNum("1 234,5 €")).toBe("1234.5");
    expect(isNum("2,5")).toBe(true);
    expect(isNum("2,5,1")).toBe(false);
    expect(frNum("2.5000")).toBe("2,5");
  });
  it("ajoute et retire un pas sans flottant ni valeur négative", () => {
    expect(stepValue("", "1")).toBe("1");
    expect(stepValue("", "-1")).toBe("");
    expect(stepValue("0,1", "0.2")).toBe("0,3");
    expect(stepValue("0,5", "-1")).toBe("0");
    expect(stepValue("abc", "1")).toBe("1");
  });
  it("additionne colis et unités", () => {
    expect(packTotal("2", "3", "6")?.toString()).toBe("15");
    expect(packTotal("", "", "6")).toBeNull();
    expect(packTotal("1,5", "", "12")?.toString()).toBe("18");
    expect(packTotal("x", "1", "6")).toBeNull();
    expect(packTotal("", "0", null)?.toString()).toBe("0");
  });
  it("redécoupe une quantité enregistrée en colis + reste", () => {
    expect(splitPacks("15", "6")).toEqual({ packs: "2", units: "3" });
    expect(splitPacks("12", "6")).toEqual({ packs: "2", units: "" });
    expect(splitPacks("0", "6")).toEqual({ packs: "", units: "0" });
    expect(splitPacks("2.5", null)).toEqual({ packs: "", units: "2,5" });
  });
});
