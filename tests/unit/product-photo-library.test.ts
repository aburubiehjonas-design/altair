import { describe, expect, it } from "vitest";
import { libraryFolder, libraryKey, libraryMatch } from "@/lib/services/product-photo-library";

// Noms fictifs, aucune image réelle.
const lib = (id: string, name: string) => ({ id, words: libraryKey(name).split(" ") });
const entries = [lib("a", "carotte"), lib("b", "carotte jaune"), lib("c", "sac sous vide 200x300"), lib("d", "sac sous vide 300x400"), lib("e", "jambon blanc"), lib("f", "jambon cuit")];

describe("photothèque ALTAIR des produits (v0.366)", () => {
  it("chaque produit prend la photo la plus précise à son nom", () => {
    expect(libraryMatch("Carottes jaunes bio 5kg", entries)).toBe("b");
    expect(libraryMatch("Carottes", entries)).toBe("a");
    expect(libraryMatch("Carotte violette", entries)).toBe("a");
    expect(libraryMatch("Sac sous vide 300x400", entries)).toBe("d");
    expect(libraryMatch("Aneth", entries)).toBeNull();
  });
  it("deux photos aussi proches : aucune, jamais au hasard", () => {
    expect(libraryMatch("Jambon blanc cuit", entries)).toBeNull();
  });
  it("dossier de catégorie lu dans le chemin", () => {
    expect(libraryFolder("ALTAIR/fruits-et-legumes/carotte.webp")).toBe("fruits-et-legumes");
    expect(libraryFolder("carotte.webp")).toBe("");
  });
});
