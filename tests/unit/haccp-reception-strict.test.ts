import { describe, expect, it } from "vitest";
import { strictColdCategories } from "@/lib/haccp/rules";

describe("réception : viande hachée et poisson frais reconnus (HACCP-05)", () => {
  it("reconnaît les produits frais à 2 °C, pas les surgelés ni les barquettes", () => {
    expect(strictColdCategories(["Steak haché 15 %", "Crème"])).toEqual(["viande_hachee"]);
    expect(strictColdCategories(["Filet de saumon", "Moules de bouchot"])).toEqual(["poisson"]);
    expect(strictColdCategories(["Saumon surgelé", "Barquette 500 g", "Barbecue"])).toEqual([]);
  });
  it("C01-005 : « Bœuf haché » et les poissons courants sont reconnus, les faux amis non", () => {
    for (const n of [
      "Bœuf haché",
      "Viande hachée 5 %",
      "BŒUF HACHÉ FAÇON BOUCHÈRE",
      "Steaks hachés",
      "Tartare de bœuf",
    ])
      expect(strictColdCategories([n]), n).toEqual(["viande_hachee"]);
    for (const n of [
      "Queue de lotte",
      "Filet de rouget",
      "Gambas crues",
      "Encornets",
      "Homard",
      "Aile de raie",
      "Huîtres n° 3",
    ])
      expect(strictColdCategories([n]), n).toEqual(["poisson"]);
    for (const n of [
      "Persil haché",
      "Ail haché",
      "Thon à l'huile",
      "Saumon fumé",
      "Moule à gâteau",
      "Tourteau fromager",
    ])
      expect(strictColdCategories([n]), n).toEqual([]);
    expect(strictColdCategories(["Sauce tartare", "Fumet de poisson", "Haché de bœuf congelé"])).toEqual([]);
    expect(strictColdCategories(["Tartare de saumon"])).toEqual(["poisson"]);
  });
});
