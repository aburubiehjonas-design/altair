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
