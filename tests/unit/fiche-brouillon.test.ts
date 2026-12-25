import { describe, expect, it } from "vitest";
import { parseRecipeDraft, recipeDraftKey } from "@/lib/recipes/recipe-draft";

const champs = ["name", "portions"];
const brouillon = {
  head: { name: "Bœuf bourguignon", portions: "4", inconnu: "x" },
  lines: [
    { source: "item:a", quantity: "1,2", unit: "kg", waste: "" },
    { source: "item:supprime", quantity: "1", unit: "kg", waste: "" },
  ],
  steps: ["Saisir la viande", ""],
  extra: { contains: ["gluten"], traces: [] },
};

describe("brouillon d'une nouvelle fiche technique", () => {
  it("reprend la saisie, sans champ inconnu ni ingrédient supprimé", () => {
    const d = parseRecipeDraft(JSON.stringify(brouillon), champs, (s) => s === "item:a");
    expect(d?.head).toEqual({ name: "Bœuf bourguignon", portions: "4" });
    expect(d?.lines.map((l) => l.source)).toEqual(["item:a"]);
    expect(d?.steps).toEqual(["Saisir la viande", ""]);
    expect(d?.extra.contains).toEqual(["gluten"]);
  });

  it("ignore un brouillon vide ou illisible", () => {
    const lire = (raw: string | null) => parseRecipeDraft(raw, champs, () => true);
    for (const raw of [null, "", "{", "[]", "null", '{"head":{"portions":"2"},"steps":[""]}'])
      expect(lire(raw)).toBeNull();
  });

  it("est propre à la personne et à la société", () => {
    expect(new Set([recipeDraftKey("o1", "u1"), recipeDraftKey("o1", "u2"), recipeDraftKey("o2", "u1")]).size).toBe(3);
  });
});
