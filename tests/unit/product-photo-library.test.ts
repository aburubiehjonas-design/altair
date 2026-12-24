import { describe, expect, it } from "vitest";
import {
  defaultFolderLabel,
  folderKey,
  libraryEntries,
  libraryFolder,
  libraryKey,
  libraryMatch,
  parseAliases,
} from "@/lib/services/purchasing/product-photo-library";
import {
  LIBRARY_PHOTO_MAX_BYTES,
  PHOTO_LOT_BATCH_BYTES,
  photoBatches,
  photoMatchesSearch,
} from "@/lib/services/purchasing/product-photo-lot-rules";

// Noms fictifs, aucune image réelle.
const lib = (id: string, name: string) => ({ id, words: libraryKey(name).split(" ") });
const entries = [
  lib("a", "carotte"),
  lib("b", "carotte jaune"),
  lib("c", "sac sous vide 200x300"),
  lib("d", "sac sous vide 300x400"),
  lib("e", "jambon blanc"),
  lib("f", "jambon cuit"),
];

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

describe("photothèque : autres noms et catégories (v0.440)", () => {
  it("un autre nom rapproche aussi la photo, sans créer d'égalité avec elle-même", () => {
    const e = libraryEntries([
      { id: "p", key: libraryKey("pomme de terre"), aliases: ["patate", "pomme terre grenaille"] },
      { id: "g", key: libraryKey("pomme golden"), aliases: [] },
    ]);
    expect(libraryMatch("Patates 10kg", e)).toBe("p");
    expect(libraryMatch("Pomme de terre grenaille", e)).toBe("p");
    expect(libraryMatch("Pomme golden", e)).toBe("g");
    expect(libraryMatch("Pomme", e)).toBeNull();
  });
  it("autres noms lus sans doublon ; clé de catégorie sans accents", () => {
    expect(parseAliases("patate, Patates ;  pdt\n, ")).toEqual(["patate", "pdt"]);
    expect(folderKey("Fruits et légumes")).toBe("fruits-et-legumes");
    expect(defaultFolderLabel("")).toBe("Sans catégorie");
  });
});

describe("photothèque : envois et recherche (audit 360°, chantier 14)", () => {
  const image = (n: number) => ({ bytes: new Uint8Array(n) });
  it("chaque envoi reste sous la limite, sans perdre ni déplacer une image", () => {
    const images = [image(LIBRARY_PHOTO_MAX_BYTES), image(LIBRARY_PHOTO_MAX_BYTES), image(10), image(20)];
    const batches = photoBatches(images);
    expect(batches.flat()).toEqual(images);
    expect(batches).toHaveLength(2);
    for (const b of batches)
      expect(b.reduce((n, i) => n + i.bytes.length, 0)).toBeLessThanOrEqual(PHOTO_LOT_BATCH_BYTES);
    expect(photoBatches([])).toEqual([]);
  });
  it("recherche par mots, dans le nom et les autres noms, sans accents", () => {
    const photo = { name: "Pâté de campagne", aliases: ["terrine"] };
    expect(photoMatchesSearch(photo, "campagne pate")).toBe(true);
    expect(photoMatchesSearch(photo, " TERRINE ")).toBe(true);
    expect(photoMatchesSearch(photo, "pate lorrain")).toBe(false);
  });
});
