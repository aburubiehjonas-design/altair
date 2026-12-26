import { describe, expect, it } from "vitest";
import { dishStatusFor, dishesToComplete, teamAnswer } from "@/lib/haccp/allergens";
import { allergenDossierBlocks } from "@/lib/services/haccp/haccp-dossier-annexes";
import type { MatrixDish } from "@/lib/services/haccp/allergen-matrix";

const tarte: MatrixDish = {
  id: "1",
  name: "Tarte",
  course: "dessert",
  courseLabel: "Dessert",
  contains: ["gluten", "lait"],
  traces: ["fruits_coque"],
  undeclared: [],
};
const salade: MatrixDish = {
  id: "2",
  name: "Salade",
  course: "entree",
  courseLabel: "Entrée",
  contains: [],
  traces: [],
  undeclared: [],
};
const soupe: MatrixDish = {
  id: "3",
  name: "Soupe",
  course: "entree",
  courseLabel: "Entrée",
  contains: ["celeri"],
  traces: [],
  undeclared: ["Bouillon"],
};

describe("allergènes pour l'équipe HACCP", () => {
  it("donne la réponse au client, la plus prudente d'abord", () => {
    expect(dishStatusFor(tarte, ["lait"])).toBe("contient");
    expect(teamAnswer(tarte, ["lait", "oeufs"])).toBe("Contient Lait");
    expect(dishStatusFor(tarte, ["fruits_coque"])).toBe("traces");
    expect(teamAnswer(tarte, ["fruits_coque"])).toMatch(/Traces de Fruits à coque/);
    expect(dishStatusFor(salade, ["gluten"])).toBe("convient");
    expect(dishStatusFor(tarte, ["sesame"])).toBe("convient");
  });
  it("une fiche incomplète n'est jamais annoncée « Convient »", () => {
    expect(dishStatusFor(soupe, ["gluten"])).toBe("a_verifier");
    expect(teamAnswer(soupe, ["gluten"])).toMatch(/demander au chef/);
    expect(dishStatusFor(soupe, ["celeri"])).toBe("contient");
    // C01-211 : des traces déclarées ne dispensent pas de demander quand un produit n'est pas vérifié.
    expect(teamAnswer({ contains: [], traces: ["lait"], undeclared: ["Bouillon"] }, ["lait"])).toBe(
      "Traces de Lait, fiche incomplète : demander au chef",
    );
    expect(dishStatusFor(soupe, [])).toBe("a_verifier");
    expect(dishesToComplete([tarte, salade, soupe]).map((d) => d.name)).toEqual(["Soupe"]);
  });
  it("rubrique du dossier PDF : plats à compléter en tête, donnée manquante si aucun plat", () => {
    const now = new Date("2026-12-13T10:00:00Z");
    const blocks = allergenDossierBlocks([tarte, salade, soupe], null, now);
    const table = blocks.find((b) => b.kind === "table");
    expect(table && table.kind === "table" && table.rows.map((r) => r[0]!.split("\n")[0])).toEqual([
      "Soupe",
      "Tarte",
      "Salade",
    ]);
    expect(table && table.kind === "table" && table.rows[0]![3]).toBe("À COMPLÉTER : Bouillon");
    expect(table && table.kind === "table" && table.rows[2]![1]).toBe("aucun");
    const empty = allergenDossierBlocks([], null, now);
    expect(empty.some((b) => b.kind === "para" && /donnée manquante/.test(b.text))).toBe(true);
  });
});
