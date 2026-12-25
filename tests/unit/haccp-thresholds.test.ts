import { describe, expect, it } from "vitest";
import { RECEPTION_CATEGORIES, THRESHOLD_BASIS_LABELS, isConform } from "@/lib/haccp/rules";

const cat = (code: string) => RECEPTION_CATEGORIES.find((c) => c.code === code)!;

describe("Seuils de réception : valeur et source affichées honnêtement", () => {
  it("un plat cuisiné élaboré à l'avance reçu à 3,5 °C est non conforme (+3 °C)", () => {
    expect(cat("plat_prepare").max).toBe("3");
    expect(isConform("3.5", null, cat("plat_prepare").max)).toBe(false);
    expect(isConform("3.0", null, cat("plat_prepare").max)).toBe(true);
  });
  it("chaque catégorie avec un seuil indique sa source ; seules les valeurs tirées de l'arrêté sont dites réglementaires", () => {
    for (const c of RECEPTION_CATEGORIES) {
      if (c.max === null) expect(c.basis).toBeNull();
      else expect(THRESHOLD_BASIS_LABELS[c.basis!]).toBeTruthy();
    }
    expect(cat("laitier").basis).toBe("etiquette");
    expect(
      RECEPTION_CATEGORIES.filter((c) => c.basis === "arrete")
        .map((c) => c.code)
        .sort(),
    ).toEqual(["abats", "glace", "plat_prepare", "surgele", "viande_hachee"]);
  });
});
