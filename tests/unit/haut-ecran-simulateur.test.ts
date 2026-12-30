import { describe, expect, it } from "vitest";

// Script de l'intégration continue (Node seul, sans types) : chargé par son chemin.
const script = "../mobile/haut-ecran.mjs";
const { mesurerHaut } = (await import(/* @vite-ignore */ script)) as {
  mesurerHaut: (c: { hauteur: number; k: number; px: (x: number, y: number) => number[] }) => {
    sombre: boolean;
    beige: boolean;
    enTrop: boolean;
    couleurs: { y: number }[];
  };
};

const GRIS = [243, 244, 246];
const PAGE = [251, 252, 254];
/** Capture fictive d'un iPhone : des bandes de couleur, chacune avec sa fin en points. */
const mesure = (...bandes: [number, number[]][]) =>
  mesurerHaut({ hauteur: 2622, k: 3, px: (_x, y) => bandes.find(([fin]) => y < fin * 3)![1] });

describe("haut de l'écran lu sur la capture du téléphone simulé (C11-197)", () => {
  it("accepte l'heure sur le gris de l'en-tête, puis la page", () => {
    expect(mesure([62, GRIS], [900, PAGE])).toMatchObject({
      beige: false,
      enTrop: false,
      couleurs: [{ y: 0 }, { y: 62 }],
    });
  });

  it("accepte une seule couleur du haut en bas", () => {
    expect(mesure([900, PAGE])).toMatchObject({ beige: false, enTrop: false });
  });

  it("refuse la bande beige", () => {
    expect(mesure([62, [244, 240, 230]], [900, PAGE]).beige).toBe(true);
  });

  it("refuse la bande sombre d'un téléphone en mode sombre", () => {
    expect(mesure([24, [48, 48, 48]], [900, PAGE]).sombre).toBe(true);
    expect(mesure([24, GRIS], [900, PAGE]).sombre).toBe(false);
  });

  it("refuse le trait bleu et rouge, et un bandeau d'information", () => {
    expect(mesure([62, GRIS], [65, [200, 40, 50]], [900, PAGE]).enTrop).toBe(true);
    expect(mesure([62, GRIS], [110, [232, 240, 252]], [900, PAGE]).enTrop).toBe(true);
  });
});
