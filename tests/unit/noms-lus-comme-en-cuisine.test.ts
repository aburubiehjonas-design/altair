import { describe, expect, it } from "vitest";
import { guessVat } from "@/lib/purchasing/import-vat";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import { guessRecipeCategoryKey } from "@/lib/recipes/categories";

describe("C03-384 : TVA proposée à l'import", () => {
  it.each([
    ["Sachet levure", "0.0550"],
    ["Sachet de levure chimique", "0.0550"],
    ["Sachet sous vide", "0.2000"],
    ["Sel adoucisseur", "0.2000"],
    ["Sel régénérant", "0.2000"],
    ["Sel fin", "0.0550"],
    ["Rosé de Provence", "0.2000"],
    ["Rosé d'Anjou", "0.2000"],
  ])("%s : %s", (name, vat) => expect(guessVat({ name })).toBe(vat));
  it("un nom inconnu reste à choisir", () => expect(guessVat({ name: "Rosée des champs" })).toBeNull());
});

describe("C03-385 : unités écrites en code dans les fichiers", () => {
  it.each([
    ["KGM", { quantity: "1", unit: "kg" }],
    ["100 GRM", { quantity: "100", unit: "g" }],
    ["CLT", { quantity: "1", unit: "cl" }],
    ["bq", { quantity: "1", unit: "barquette" }],
    ["pk 6", { quantity: "1", unit: "pack", count: "6" }],
  ])("%s", (raw, read) => expect(readFileUnit(raw)).toEqual(read));
});

describe("C03-386 : tartes salées et œufs en entrée", () => {
  it.each([
    ["Tarte aux poireaux", "entrees"],
    ["Tarte fine à la tomate", "entrees"],
    ["Tarte à l'oignon", "entrees"],
    ["Cake aux olives", "entrees"],
    ["Œufs mayonnaise", "entrees"],
    ["Œuf mimosa", "entrees"],
    ["Tarte aux pommes", "patisseries"],
    ["Tarte au fromage blanc", "patisseries"],
    ["Cake au citron", "patisseries"],
    ["Œufs brouillés", "brunch"],
    ["Mayonnaise", "sauces"],
  ])("%s : %s", (name, key) => expect(guessRecipeCategoryKey(name)).toBe(key));
});
