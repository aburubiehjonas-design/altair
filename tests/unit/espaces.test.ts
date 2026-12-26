import { expect, it } from "vitest";
import { insecable } from "@/lib/format/espaces";

it("un signe de ponctuation ne commence jamais une ligne (C08-168)", () => {
  expect(insecable("d'abord « Produit rappelé : ne pas servir ».")).toBe(
    "d'abord «\u00a0Produit rappelé\u00a0: ne pas servir\u00a0».",
  );
  expect(insecable("nourriture 41,6 %, objectif 28,0 %")).toBe("nourriture 41,6\u00a0%, objectif 28,0\u00a0%");
  expect(insecable("prévu à 11:00 · Café")).toBe("prévu à 11:00 · Café");
});

it("un nombre ne se sépare jamais de ses degrés (appli HACCP, tour 81)", () => {
  expect(insecable("2,5 °C")).toBe("2,5\u00a0°C");
  expect(insecable("0 à 4 °C")).toBe("0 à 4\u00a0°C");
});
