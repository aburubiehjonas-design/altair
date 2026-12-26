import { describe, expect, it } from "vitest";
import { amountChange, evolutionText, salesSide } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";

// Audit Finance du 15/12/2026, lot 2 « Une seule vérité » (v0.459).
describe("audit Finance lot 2 : règles pures", () => {
  it("F-14 : au-delà de +200 %, « × N » ; jamais sur une base négative", () => {
    expect(evolutionText("12.4")).toBe("+12,4 %");
    expect(evolutionText("-35.0")).toBe("−35,0 %");
    expect(evolutionText("200.0")).toBe("+200,0 %");
    expect(evolutionText("300.0")).toBe("× 4,0");
    expect(evolutionText("10673.6")).toBe("× 108");
    expect(amountChange("300", "-100")).toMatch(/^\+400,00\s€$/);
  });

  it("F-15 : catégorie de caisse rangée en boissons ou nourriture, mot par mot", () => {
    expect(salesSide("Vins rouges")).toBe("drinks");
    expect(salesSide("BOISSONS CHAUDES")).toBe("drinks");
    expect(salesSide("Cafés & thés")).toBe("drinks");
    expect(salesSide("Bar")).toBe("drinks");
    expect(salesSide("Gâteaux")).toBe("food"); // « gâteau » ne contient pas le mot « eau »
    expect(salesSide("Barbecue")).toBe("food");
    // FIN-07 : mots ambigus seuls ou avec un fruit seulement.
    for (const c of ["Plat chaud", "Entrées froides", "Jus de viande", "Café gourmand", "Le bar à huîtres"])
      expect(salesSide(c)).toBe("food");
    for (const c of ["Cafés", "Jus d'orange", "Boissons froides", "Le bar"]) expect(salesSide(c)).toBe("drinks");
    expect(salesSide("Plats")).toBe("food");
    // C19-068 : pluriels et rayons de bar comptés jusque-là en nourriture ; une planche apéro reste un plat.
    for (const c of ["Whiskys", "Rhums", "Gins & vodkas", "Sirops", "Limonades", "Mocktails", "Tisanes", "Sakés"])
      expect(salesSide(c)).toBe("drinks");
    expect(salesSide("Planches apéro")).toBe("food");
    expect(salesSide(null)).toBeNull();
    expect(salesSide("  ")).toBeNull();
  });

  it("F-10 : écrire dans Pennylane = direction ; le comptable gère la banque sans écrire", () => {
    expect(hasPermission("owner", "pennylane.write")).toBe(true);
    expect(hasPermission("director", "pennylane.write")).toBe(true);
    expect(hasPermission("accountant", "bank.manage")).toBe(true);
    expect(hasPermission("accountant", "pennylane.write")).toBe(false);
  });
});
