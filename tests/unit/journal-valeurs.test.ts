import { expect, it } from "vitest";
import { changements, valeurLisible } from "@/lib/compliance/journal-valeurs";

// C07-276 (audit 360°, 29/12/2026) : le détail d'une ligne du journal se lit en français.
const R = "1266e642-e617-4b4b-8d76-5d93ac45a69e";

it("valeurs dites comme à l'écran", () => {
  const noms = new Map([[R, "Le Quai"]]);
  expect(
    [
      ["enabled", true],
      ["note", null],
      ["note", ""],
      ["from", "2027-08-02"],
      ["normalRatePct", "25.5"],
      ["postTime", "10:00"],
      ["weekdays", [2, 5]],
      ["role", "director"],
      ["establishments", [R]],
      ["establishments", ["00000000-0000-4000-8000-000000000000"]],
      ["added", ["audit.view"]],
      ["addressLine", "[masqué · 1deaa952]"],
      ["closures", [{ from: "2027-08-02", to: "2027-08-09", label: "Congés" }]],
    ].map(([k, v]) => valeurLisible(k as string, v, noms)),
  ).toEqual([
    "oui",
    "vide",
    "vide",
    "02/08/2027",
    "25,5",
    "10:00",
    "mardi, vendredi",
    "Directeur",
    "Le Quai",
    "autre fiche",
    "Voir le journal d'audit",
    "masqué",
    expect.stringMatching(/02\/08\/2027.*09\/08\/2027.*Congés/),
  ]);
  expect(valeurLisible("note", "a".repeat(500))).toHaveLength(200);
});

it("seules les informations changées sont citées, un groupe est ouvert", () => {
  const c = changements(
    { name: "A", updatedAt: "1", hrSettings: { rcsCity: "Paris", restaurants: { [R]: { urssaf: "Nord" } } } },
    { name: "A", updatedAt: "2", hrSettings: { rcsCity: "Lyon", restaurants: { [R]: { urssaf: "Sud" } } }, extra: 1 },
    new Map([[R, "Le Quai"]]),
  );
  expect(c.map((x) => [x.avant, x.apres])).toEqual([
    ["Paris", "Lyon"],
    ["Nord", "Sud"],
  ]);
  expect(c[1]!.label).toContain("(Le Quai)");
  expect(changements(null, { a: 1 })).toEqual([]);
});
