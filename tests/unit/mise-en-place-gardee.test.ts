import { describe, expect, it } from "vitest";
import { keepPlan, keptPlan, planFrom, planQuery } from "@/lib/recipes/last-plan";

/** Tour 114 de l'appli Commande : la mise en place se perdait dès qu'on quittait la page. */
describe("mise en place gardée sur l'appareil", () => {
  const carte = Array.from({ length: 300 }, (_, i) => `plat-${i}`);

  it("l'adresse ne porte que les plats prévus, même pour une carte de 300 plats", () => {
    const formulaire = carte.map((id, i): [string, string] => [`q_${id}`, i === 7 ? "12" : i === 3 ? "5" : ""]);
    expect(planQuery(planFrom(formulaire))).toBe("q_plat-3=5&q_plat-7=12");
  });

  it("même liste dans un autre ordre : mêmes cases cochées", () => {
    const a = { recipeId: "a", servings: 2 },
      b = { recipeId: "b", servings: 3 };
    expect(planQuery([b, a])).toBe(planQuery([a, b]));
  });

  it("reprise dans les douze heures, sans les plats retirés de la carte ni ceux d'un autre restaurant", () => {
    const raw = keepPlan("q_a=12&q_retire=4", 0);
    expect(keptPlan(raw, new Set(["a", "b"]), 3_600_000)).toEqual({ query: "q_a=12", dishes: 1 });
    expect(keptPlan(raw, new Set(["b"]), 3_600_000)).toBeNull();
    expect(keptPlan(raw, new Set(["a"]), 12 * 3_600_000)).toBeNull();
  });

  it.each([null, "", "{", "[]", "3", '{"at":0}', '{"at":0,"query":"q_a=-1&q_a=x"}'])("contenu abîmé : %s", (raw) => {
    expect(keptPlan(raw, new Set(["a"]), 1)).toBeNull();
  });
});
