import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fileProductName,
  isLotImage,
  matchPhotoLot,
  nameWords,
  autreFormatDImage,
  sortLotFiles,
  type LotItem,
} from "@/lib/services/purchasing/product-photo-lot-rules";

// Noms de produits fictifs (aucune donnée réelle de restaurant).
const item = (id: string, name: string, photo: LotItem["photo"] = "aucune"): LotItem => ({ id, name, photo });

describe("photos de produits en lot : lecture des noms (v0.353)", () => {
  it("ignore accents, casse, pluriels, mots vides et quantités", () => {
    expect(nameWords("Carottes jaunes BIO 5kg")).toEqual(["carotte", "jaune", "bio"]);
    expect(nameWords("Pâte d'amande")).toEqual(["pate", "amande"]);
    expect(nameWords("Poireaux")).toEqual(["poireau"]);
    expect(nameWords("Noix de cajou")).toEqual(["noix", "cajou"]);
    // v0.363 : une dimension distingue deux formats (« sac-sous-vide-200x300 » et « 300x400 » ne sont pas des doublons).
    expect(nameWords("Sac sous vide 200x300")).toEqual(["sac", "sous", "vide", "200x300"]);
    expect(nameWords("Boîte 1,35L")).toEqual(["boite"]);
    expect(fileProductName("ALTAIR/fruits-et-legumes/carotte-jaune.webp")).toBe("carotte jaune");
  });
  it("ne prend que les images, hors copies de macOS et fichiers cachés", () => {
    expect(isLotImage("ALTAIR/charcuterie/coppa-tranche.webp")).toBe(true);
    expect(isLotImage("A/b.JPG")).toBe(true);
    expect(isLotImage("__MACOSX/A/._b.webp")).toBe(false);
    expect(isLotImage("A/.cache.png")).toBe(false);
    expect(isLotImage("A/notes.txt")).toBe(false);
  });
});

describe("photos de produits en lot : rapprochement (v0.353)", () => {
  const files = [
    "ALTAIR/legumes/carotte.webp",
    "ALTAIR/legumes/carotte-jaune.webp",
    "ALTAIR/legumes/carotte-violette.webp",
    "ALTAIR/legumes/basilic.webp",
    "ALTAIR/charcuterie/jambon-sec.webp",
    "ALTAIR/legumes/aneth.webp",
  ];
  it("chaque image va sur le produit le plus proche, jamais sur un voisin", () => {
    const r = matchPhotoLot(files, [
      item("1", "Carottes"),
      item("2", "Carotte jaune bio 5 kg"),
      item("3", "Carottes violettes"),
      item("4", "Basilic botte"),
      item("5", "Jambon blanc"),
    ]);
    const by = Object.fromEntries(r.map((m) => [fileProductName(m.file), m]));
    expect(by["carotte"]).toMatchObject({ status: "place", itemId: "1" });
    expect(by["carotte jaune"]).toMatchObject({ status: "place", itemId: "2" });
    expect(by["carotte violette"]).toMatchObject({ status: "place", itemId: "3" });
    expect(by["basilic"]).toMatchObject({ status: "place", itemId: "4" });
    expect(by["jambon sec"]!.status).toBe("aucun_produit");
    expect(by["aneth"]!.status).toBe("aucun_produit");
  });
  it("garde la photo mise par le restaurant, sauf demande ; remplace celle d'un lot précédent", () => {
    const items = [item("1", "Basilic", "restaurant"), item("2", "Aneth", "lot")];
    const r = matchPhotoLot(files, items);
    expect(r.find((m) => m.file.endsWith("basilic.webp"))).toMatchObject({ status: "photo_restaurant", itemId: "1" });
    expect(r.find((m) => m.file.endsWith("aneth.webp"))).toMatchObject({
      status: "place",
      itemId: "2",
      replaces: "lot",
    });
    expect(matchPhotoLot(files, items, true).find((m) => m.file.endsWith("basilic.webp"))).toMatchObject({
      status: "place",
      replaces: "restaurant",
    });
  });
  it("plusieurs produits aussi proches : rien n'est posé, les choix sont rendus", () => {
    const r = matchPhotoLot(["A/avocat.webp"], [item("1", "Avocat Hass"), item("2", "Avocat Ettinger")]);
    expect(r[0]).toMatchObject({ status: "plusieurs", candidates: ["Avocat Ettinger", "Avocat Hass"] });
  });
  it("une image en double (même nom dans deux dossiers) n'est posée qu'une fois", () => {
    const r = matchPhotoLot(["A/x/aneth.webp", "A/y/aneth.webp"], [item("1", "Aneth")]);
    expect(r.map((m) => m.status)).toEqual(["place", "doublon"]);
  });
  it("doublons jamais posés : même image deux fois, ou image déjà sur le produit (v0.358)", () => {
    const h = "a".repeat(64),
      k = "b".repeat(64);
    const r = matchPhotoLot(
      ["A/aneth.webp", "A/basilic.webp", "A/carotte.webp"],
      [item("1", "Aneth"), item("2", "Basilic"), { ...item("3", "Carotte", "lot"), photoSha: k }],
      false,
      { "A/aneth.webp": h, "A/basilic.webp": h, "A/carotte.webp": k },
    );
    expect(r.map((m) => m.status)).toEqual(["place", "doublon", "deja_en_place"]);
  });
  it("deux formats du même article ne sont pas des doublons (v0.363)", () => {
    const r = matchPhotoLot(
      ["A/sac-sous-vide-200x300.webp", "A/sac-sous-vide-300x400.webp"],
      [item("1", "Sac sous vide 200x300"), item("2", "Sac sous vide 300x400")],
    );
    expect(r.map((m) => m.status === "place" && m.itemId)).toEqual(["1", "2"]);
  });
});

describe("photos de produits en lot : images écartées (C03-067)", () => {
  it("chaque image écartée est nommée avec sa raison ; dossiers et copies de macOS restent muets", () => {
    const mo = 1024 * 1024;
    const r = sortLotFiles([
      { path: "lot/", size: 0 },
      { path: "lot/carotte.webp", size: 5 * mo },
      { path: "lot/navet.jpg", size: 6.25 * mo },
      { path: "lot/IMG_1.HEIC", size: mo },
      { path: "__MACOSX/lot/._carotte.webp", size: 9 * mo },
      { path: "__MACOSX/lot/._IMG_1.HEIC", size: 1 },
      { path: "lot/liste.txt", size: 1 },
    ]);
    expect(r.keep).toEqual(["lot/carotte.webp"]);
    expect(r.aside).toEqual([
      { file: "lot/navet.jpg", reason: "trop lourde, 6,3 Mo pour 5 Mo au plus" },
      { file: "lot/IMG_1.HEIC", reason: "format non pris en charge, enregistrez-la en JPEG, PNG ou WebP" },
    ]);
  });

  it("au-delà de 2 000 images, les suivantes sont nommées au lieu de disparaître", () => {
    const r = sortLotFiles(Array.from({ length: 2002 }, (_, i) => ({ path: `p${i}.png`, size: 10 })));
    expect([r.keep.length, r.aside.map((x) => x.file)]).toEqual([2000, ["p2000.png", "p2001.png"]]);
  });

  it("photo d'iPhone citée, copie du Mac et autre document non (C14-121)", () => {
    expect(
      ["lot/IMG_1.HEIC", "logo.svg", "a.webp", "__MACOSX/lot/._IMG_1.HEIC", "liste.txt"].map(autreFormatDImage),
    ).toEqual([true, true, false, false, false]);
  });
});

describe("aperçu du lot : un message ne reste pas quand il n'est plus vrai (C12-138)", () => {
  const code = readFileSync("src/app/(app)/achats/mercuriales/photos/lot-etat.ts", "utf8");
  const corps = (nom: string) => code.slice(code.indexOf(`const ${nom} = `)).split("\n  };")[0]!;
  it("un nouvel essai efface l'erreur du précédent avant d'interroger le serveur", () => {
    expect(corps("preview")).toMatch(/setError\(null\);[^]*await planPhotoLotAction\(/);
  });
  it("« Changer » sur une autre image n'emporte pas le refus de la précédente", () => {
    expect(corps("changer")).toMatch(/setTaken\(null\);\s*setEditing\(/);
  });
});
