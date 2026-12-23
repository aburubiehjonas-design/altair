import { describe, expect, it } from "vitest";
import { sansAccent, trouve } from "@/lib/format/sans-accent";

describe("recherche sans accent", () => {
  it("accents, majuscules, ligatures et apostrophes ignorés", () => {
    expect(sansAccent("Crème BRÛLÉE à l’Œuf")).toBe("creme brulee a l'oeuf");
    expect(trouve("Épicerie fine", " epicerie ")).toBe(true);
    expect(trouve("Bœuf haché", "boeuf hache")).toBe(true);
    expect(trouve("Creme", "crème")).toBe(true);
    expect(trouve(null, "x")).toBe(false);
  });
});
