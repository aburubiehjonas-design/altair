import { describe, expect, it } from "vitest";
import { callNumbers } from "@/lib/search/numeros";

describe("numéros à toucher sous une réponse de l'aide", () => {
  it.each([
    ["Il gonfle ? Appelez le 15 ou le 112 sans attendre.", ["15", "112"]],
    ["Discrimination : appelez le 3928, gratuit. En danger : le 17.", ["17", "3928"]],
    ["Vous avez 15 jours pour changer d'avis.", []],
    ["Jusqu'à 1 500 € par mois.", []],
    ["Avant le 1er mai, au plus tard 2 mois avant.", []],
  ])("« %s »", (text, numbers) => expect(callNumbers(text)).toEqual(numbers));
});

it("les consignes proposent leurs numéros", () => {
  expect(callNumbers("Appelez le 15 ou le 112 maintenant.")).toEqual(["15", "112"]);
  expect(callNumbers("En danger, appelez le 17. Pour parler : le 3114, gratuit.")).toEqual(["17", "3114"]);
  expect(callNumbers("Appelez le 15, ou le centre antipoison : 01 40 05 48 48.")).toEqual(["15", "01 40 05 48 48"]);
  expect(callNumbers("Sortez, puis appelez le 18 de dehors.")).toEqual(["18"]);
});

it("C11-171 : une date ou un taux n'est jamais un numéro d'urgence", () => {
  for (const t of [
    "Elle est due au 15 décembre, avec un acompte au 15 juin.",
    "Payez l'URSSAF le 5 ou le 15 du mois, avant le 17/12.",
    "La taxe passe au 18 %, au 17,5 %.",
    "La cuisine ferme le 18 août.",
  ])
    expect(callNumbers(t), t).toEqual([]);
});
