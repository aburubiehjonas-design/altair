import { expect, it } from "vitest";
import { insecable } from "@/lib/format/espaces";

it("un signe de ponctuation ne commence jamais une ligne (C08-168)", () => {
  expect(insecable("d'abord « Produit rappelé : ne pas servir ».")).toBe(
    "d'abord «\u00a0Produit rappelé\u00a0: ne pas servir\u00a0».",
  );
  expect(insecable("nourriture 41,6 %, objectif 28,0 %")).toBe("nourriture 41,6\u00a0%, objectif 28,0\u00a0%");
  expect(insecable("prévu à 11:00 · Café")).toBe("prévu à 11:00 · Café");
});
