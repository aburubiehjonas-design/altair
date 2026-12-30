import { expect, it } from "vitest";
import { compareListes } from "@/lib/structure/compare-listes";

const e = (nom: string, valeur = "v", cle?: string) => ({ nom, valeur, ...(cle ? { cle } : {}) });

it("mêmes éléments dans un autre ordre, casse ou espaces : aucune différence", () => {
  expect(compareListes([e("Sol"), e("Plan  de travail")], [e("plan de travail"), e("SOL")], "A", "B")).toEqual([]);
  expect(compareListes([], [], "A", "B")).toEqual([]);
});
it("même nom, même nombre de points, contenu différent", () => {
  expect(compareListes([e("Fermeture", "2 points", "gaz")], [e("Fermeture", "2 points", "eau")], "A", "B")).toEqual([
    "Fermeture : contenu différent",
  ]);
});
it("un nom en double d'un seul côté est une différence, et une longue liste est abrégée", () => {
  expect(compareListes([e("Sol"), e("Sol")], [e("Sol")], "A", "B")).toHaveLength(1);
  const dix = Array.from({ length: 10 }, (_, i) => e(`N${i}`));
  expect(compareListes(dix, [], "A", "B")).toEqual(["Seulement à A : N0, N1, N2, N3, N4, N5 et 4 de plus"]);
  const autres = dix.map((x) => ({ ...x, valeur: "w" }));
  expect(compareListes(dix, autres, "A", "B").at(-1)).toBe("Et 4 autres différences");
});
