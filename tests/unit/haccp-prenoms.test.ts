import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { personNames } from "@/lib/haccp/prenoms";

describe("prénoms de la tablette et des étiquettes", () => {
  it("deux homonymes se distinguent, les autres gardent l'initiale (C01-155)", () => {
    const n = personNames([
      { id: "1", first: "Max", last: "Faure" },
      { id: "2", first: "max ", last: "fontaine" },
      { id: "3", first: "Max", last: "Petit" },
      { id: "4", first: "Léa", last: null },
    ]);
    expect([...n.values()]).toEqual(["Max Faure", "max fontaine", "Max P.", "Léa"]);
  });
  it("aucune personne de l'équipe n'est laissée de côté (C01-154)", () => {
    const f = readFileSync("src/lib/services/account/tablets.ts", "utf8");
    const bloc = f.slice(
      f.indexOf("export async function haccpPeople"),
      f.indexOf("export async function chooseHaccpPerson"),
    );
    expect(bloc).not.toContain(".limit(");
  });
});
