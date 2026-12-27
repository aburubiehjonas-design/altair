import { describe, expect, it } from "vitest";
import { nomLibrePossible } from "@/lib/haccp/kitchen-labels";

describe("C01-317 : étiquette au nom tapé", () => {
  const noms = ["Sauce tomate", "Crème pâtissière"];
  it("un nom proche dans la liste ne cache plus le nom tapé", () => {
    expect(nomLibrePossible(noms, "Sauce")).toBe(true);
    expect(nomLibrePossible(noms, "")).toBe(true);
  });
  it("un nom déjà dans la liste n'est pas proposé en double", () => {
    expect(nomLibrePossible(noms, " creme patissiere ")).toBe(false);
  });
});
