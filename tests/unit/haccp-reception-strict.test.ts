import { describe, expect, it } from "vitest";
import { strictColdCategories } from "@/lib/haccp/rules";

describe("réception : viande hachée et poisson frais reconnus (HACCP-05)", () => {
  it("reconnaît les produits frais à 2 °C, pas les surgelés ni les barquettes", () => {
    expect(strictColdCategories(["Steak haché 15 %", "Crème"])).toEqual(["viande_hachee"]);
    expect(strictColdCategories(["Filet de saumon", "Moules de bouchot"])).toEqual(["poisson"]);
    expect(strictColdCategories(["Saumon surgelé", "Barquette 500 g", "Barbecue"])).toEqual([]);
  });
});
