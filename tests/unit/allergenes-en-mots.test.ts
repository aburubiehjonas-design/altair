import { describe, expect, it } from "vitest";
import { ALLERGENS, allergensInWords } from "@/lib/recipes/allergens";

const cells = (c: string[], t: string[] = []) =>
  ALLERGENS.map((a) => (c.includes(a.label) ? "c" : t.includes(a.label) ? "t" : "-")).join("");

describe("allergènes d'un plat en toutes lettres (tour 90)", () => {
  it("nomme aussi les derniers de la liste, qui sortaient de l'écran", () => {
    expect(allergensInWords(cells(["Lait", "Mollusques"], ["Lupin"]), false)).toBe(
      "Contient : lait, mollusques. Traces possibles : lupin.",
    );
  });
  it("ne dit jamais « aucun » tant qu'un produit n'est pas vérifié", () => {
    expect(allergensInWords(cells([]), true)).toBe("Allergènes pas encore vérifiés.");
    expect(allergensInWords(cells(["Lait"]), true)).toBe("Contient : lait. Liste incomplète.");
    expect(allergensInWords(cells([]), false)).toBe("Aucun des 14 allergènes déclaré.");
  });
});
