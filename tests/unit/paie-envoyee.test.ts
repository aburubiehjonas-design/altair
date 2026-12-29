import { expect, it } from "vitest";
import { hoursMoved, sentLines } from "@/lib/team/paie-envoyee";

it("lignes du bulletin, sans les montants ni les colonnes vides", () => {
  const l = sentLines([
    { heures: "151,50 (dont 8,00 à venir)", comp10: "4,33", sup10: "", repas: "21", primes: "300,00 € (Noël)" },
  ]);
  expect(l.map((x) => [x.key, x.value])).toEqual([
    ["heures", "151,50 h"],
    ["comp10", "4,33 h"],
    ["repas", "21"],
  ]);
});
it("deux restaurants : les parts s'additionnent", () => {
  expect(sentLines([{ heures: "100,33" }, { heures: "51,17", repas: "3" }]).map((x) => x.value)).toEqual([
    "151,50 h",
    "3",
  ]);
});
it("un arrondi au centième n'est pas un changement, dix minutes oui", () => {
  expect(hoursMoved([{ heures: "100,33" }], 6020)).toBe(false);
  expect(hoursMoved([{ heures: "100,33" }], 6030)).toBe(true);
  expect(hoursMoved([], 6030)).toBe(false);
});
