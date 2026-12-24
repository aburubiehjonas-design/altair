import { describe, expect, it } from "vitest";
import { parsePageRanges, parseSetting } from "@/lib/pdf-engine/parse";
import { redactionTerms } from "@/lib/pdf-engine/redact";

describe("réglage chiffré", () => {
  it("lit la virgule et le point, garde la valeur d'origine si c'est vide", () => {
    expect(parseSetting("2,5", 10, 1, 80, false)).toBe(2.5);
    expect(parseSetting("2.5", 10, 1, 80, false)).toBe(2.5);
    expect(parseSetting("", 10, 1, 80, false)).toBe(10);
    expect(parseSetting(undefined, 10, 1, 80, true)).toBe(10);
  });
  it("ne remplace jamais en silence une valeur impossible", () => {
    for (const v of ["0", "-5", "99", "abc", "1e1", "2 3"]) expect(parseSetting(v, 10, 1, 80, false)).toBeNull();
    expect(parseSetting("2,5", 1, 1, 80, true)).toBeNull();
  });
});

describe("pages choisies", () => {
  it("accepte les espaces, « 4- », paires et impaires", () => {
    expect(parsePageRanges("1 3 5", 5)).toEqual({ pages: [1, 3, 5] });
    expect(parsePageRanges("1 - 3 , 5", 5)).toEqual({ pages: [1, 2, 3, 5] });
    expect(parsePageRanges("4-", 6)).toEqual({ pages: [4, 5, 6] });
    expect(parsePageRanges("paires", 5)).toEqual({ pages: [2, 4] });
    expect(parsePageRanges("Impaires", 5)).toEqual({ pages: [1, 3, 5] });
    expect("error" in parsePageRanges("paires", 1)).toBe(true);
    expect("error" in parsePageRanges("-2", 5)).toBe(true);
  });
  it("comprend une phrase ordinaire", () => {
    for (const [said, pages] of [
      ["1 à 3", [1, 2, 3]],
      ["Pages 1 à 3 et 5", [1, 2, 3, 5]],
      ["de 2 au 4", [2, 3, 4]],
      ["2 à la dernière", [2, 3, 4, 5]],
      ["la première et la dernière", [1, 5]],
      ["3 jusqu'à fin", [3, 4, 5]],
      ["toutes", [1, 2, 3, 4, 5]],
    ] as const)
      expect(parsePageRanges(said, 5), said).toEqual({ pages });
    expect("error" in parsePageRanges("les pages", 5)).toBe(true);
    expect("error" in parsePageRanges("1 ou 3", 5)).toBe(true);
  });
  it("borne une demande démesurée et le texte repris dans le message", () => {
    expect(parsePageRanges("1-1000,".repeat(50), 1000)).toEqual({
      error: "Trop de pages demandées : 5000 au plus en une fois.",
    });
    const r = parsePageRanges("é".repeat(400), 5);
    expect("error" in r && r.error.length).toBeLessThan(120);
  });
});

describe("mots à masquer", () => {
  it("dit lequel ne peut pas être cherché, au lieu de l'oublier", () => {
    expect(redactionTerms("Dupont ; 169,12\nMartin;Dupont;")).toEqual({
      terms: ["Dupont", "169,12", "Martin"],
      refused: null,
    });
    expect(redactionTerms("Dupont;A").refused).toMatch(/« A » est trop court/);
    expect(redactionTerms(" ; ").refused).toMatch(/au moins un mot/);
    expect(redactionTerms(Array.from({ length: 41 }, (_, i) => `mot${i}`).join(";")).refused).toMatch(/40 au plus/);
  });
});
