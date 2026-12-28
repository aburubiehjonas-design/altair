import { expect, it } from "vitest";
import { extractFreeLines } from "@/lib/imports/inventory-file";

/** C03-392 : lignes d'un inventaire PDF qui disparaissaient sans un mot, ou dont la contenance était prise pour le comptage. */
const read = (text: string) => extractFreeLines(text).rows.map((r) => [r.name, r.quantity, r.unit]);

it.each([
  ["3 cartons coca", ["coca", "3", "cartons"]],
  ["2,5 kg farine", ["farine", "2.5", "kg"]],
  ["6 bouteilles de vin rouge", ["vin rouge", "6", "bouteilles"]],
  ["12 citrons", ["citrons", "12", null]],
  ["12 œufs", ["œufs", "12", null]],
  ["4 Coca 33cl", ["Coca 33cl", "4", null]],
  ["Whisky 1/2 bouteille", ["Whisky", "0.5", "bouteille"]],
  ["Rhum 2 1/2 bouteilles", ["Rhum", "2.5", "bouteilles"]],
  ["Câpres 1/2 3", ["Câpres 1/2", "3", null]],
  ["Tomates 5 kg", ["Tomates", "5", "kg"]],
  ["4 épices 2 kg", ["4 épices", "2", "kg"]],
])("%s", (line, row) => expect(read(line)).toEqual([row]));

it("adresses, dates et contenants seuls ne sont pas des produits", () => {
  expect(read("Sel 3\n12 rue de Paris\n75000 Paris\n28 décembre 2026\n3 sacs\n2 pages")).toEqual([["Sel", "3", null]]);
});
