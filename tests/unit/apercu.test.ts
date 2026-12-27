import { describe, expect, it } from "vitest";
import { apercu } from "@/lib/format/apercu";

describe("début d'un texte dans une liste", () => {
  it("coupe entre deux mots, sans casser un émoji", () => {
    expect(apercu("Soirée jazz", 40)).toBe("Soirée jazz");
    expect(apercu("Menu du midi, à partir de lundi", 16)).toBe("Menu du midi, à…");
    expect(apercu("Menu du midi, à partir de lundi", 13)).toBe("Menu du midi…");
    expect(apercu("Ligne 1\n\nLigne 2", 40)).toBe("Ligne 1 Ligne 2");
    // « slice(0, 5) » laissait un demi-émoji.
    expect(apercu("Bon 🍷🍷🍷🍷 vin", 5)).toBe("Bon 🍷…");
    expect(apercu("🍷🍷🍷🍷", 3)).toBe("🍷🍷🍷…");
    expect(apercu("👩‍🍳👩‍🍳", 2)).toBe("👩…");
    expect(apercu("招牌牛排配红酒", 4)).toBe("招牌牛排…");
    expect(apercu("", 10)).toBe("");
  });
});
