import { describe, expect, it } from "vitest";
import { byNaturalName, equipmentChoices, matchesWords } from "@/lib/maintenance/choice";

const list = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${i + 1}`,
    name: `Frigo ${i + 1}`,
    location: i % 2 ? "Réserve" : null,
  }));
const none = { query: "", showAll: false, chosen: "" };

describe("choix de l'équipement en panne (C06-155)", () => {
  it("range « Frigo 2 » avant « Frigo 10 »", () => {
    expect([{ name: "Frigo 10" }, { name: "Frigo 2" }].sort(byNaturalName)[0]!.name).toBe("Frigo 2");
  });
  it("montre tout quand il y a peu d'équipements", () => {
    expect(equipmentChoices(list(14), none)).toMatchObject({ cut: false, shown: { length: 14 } });
  });
  it("montre les premiers au-delà, et garde visible celui qui est choisi", () => {
    const { shown, cut } = equipmentChoices(list(40), { ...none, chosen: "e30" });
    expect(cut).toBe(true);
    expect(shown.map((e) => e.id)).toEqual(["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e30"]);
    expect(equipmentChoices(list(40), { ...none, showAll: true }).shown).toHaveLength(40);
  });
  it("cherche dans le nom et l'emplacement, sans accent ni majuscule, dans toute la liste", () => {
    const { shown, cut } = equipmentChoices(list(40), { ...none, query: " RESERVE  frigo 40" });
    expect(cut).toBe(false);
    expect(shown.map((e) => e.id)).toEqual(["e40"]);
    expect(equipmentChoices(list(40), { ...none, query: "four" }).shown).toEqual([]);
  });
});

describe("recherche dans les cases à cocher (C06-187)", () => {
  it("chaque mot compte, sans accent ni majuscule ; rien d'écrit montre tout", () => {
    expect(matchesWords("Vitrine réfrigérée 2", "REFRIG 2")).toBe(true);
    expect(matchesWords("Vitrine réfrigérée 2", "vitrine 3")).toBe(false);
    expect(matchesWords("Four", "  ")).toBe(true);
  });
});
