import { describe, expect, it } from "vitest";
import { huileChangee } from "@/lib/ialtair/huile-changee";

describe("huile changée, écrite en action corrective (C01-497)", () => {
  it.each([
    "Huile changée",
    "huile du bac changée",
    "L'huile a été remplacée",
    "Changement d'huile",
    "On a changé l'huile",
  ])("oui : %s", (a) => expect(huileChangee(a)).toBe(true));
  it.each([
    null,
    "Huile à changer",
    "Huile pas changée",
    "Huile changée demain",
    "Thermostat baissé",
    "Changer l'huile",
  ])("non : %s", (a) => expect(huileChangee(a)).toBe(false));
});
