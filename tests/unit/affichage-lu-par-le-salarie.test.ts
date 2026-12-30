import { expect, it } from "vitest";
import { filledLines } from "@/lib/compliance/postings";

it("le salarié ne lit que les phrases remplies de l'affichage (tour 251)", () => {
  expect(filledLines(["À compléter (IDCC À compléter)", "Consultable : Bureau"])).toEqual(["Consultable : Bureau"]);
  expect(filledLines(["Convention HCR (IDCC À compléter)"])).toEqual(["Convention HCR"]);
  expect(filledLines(["Responsable : Bistrot. Contact pour vos données : À compléter."])).toEqual([
    "Responsable : Bistrot.",
  ]);
  expect(filledLines(["SAMU : 15\nMédecin : À compléter\nPompiers : 18"])).toEqual(["SAMU : 15\nPompiers : 18"]);
  expect(filledLines(["Une phrase. Une autre."])).toEqual(["Une phrase. Une autre."]);
});
