import { describe, expect, it } from "vitest";
import { nomsCourts } from "@/lib/team/noms-courts";

const noms = (...xs: [string, string][]) => [
  ...nomsCourts(xs.map(([firstName, lastName], i) => ({ id: String(i), firstName, lastName }))).values(),
];

describe("noms courts d'une équipe (tour 200)", () => {
  it("prénom et initiale tant que personne ne porte le même", () => {
    expect(noms(["Karim", "Moreau"], ["Léa", "Martin"])).toEqual(["Karim M.", "Léa M."]);
  });
  it("s'allonge juste assez pour distinguer deux personnes", () => {
    expect(noms(["Karim", "Moreau"], ["karim", "Martin"], ["Karim", "Diallo"])).toEqual([
      "Karim Mo.",
      "karim Ma.",
      "Karim D.",
    ]);
  });
  it("un nom qui commence par l'autre s'écrit en entier", () => {
    expect(noms(["Léa", "Petit"], ["Léa", "Petitjean"])).toEqual(["Léa Petit", "Léa Petitj."]);
  });
  it("nom en plusieurs mots, nom d'une lettre, vrais homonymes", () => {
    expect(noms(["Ana", "de Sousa"], ["Ana", "de Lima"])).toEqual(["Ana de S.", "Ana de L."]);
    expect(noms(["Bo", "O"])).toEqual(["Bo O."]);
    expect(noms(["Bo", "Li"], ["Bo", "Li"])).toEqual(["Bo Li", "Bo Li"]);
  });
});
