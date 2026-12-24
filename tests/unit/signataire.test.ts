import { describe, expect, it } from "vitest";
import { sameSigner } from "@/lib/team/signataire";

describe("même signataire (C07-037)", () => {
  it.each([
    ["Jean Dupont", "M. DUPONT Jean"],
    ["Zoé Exemple", "ZOE EXEMPLE"],
    ["Jean Dupont", "Jean-Pierre Dupont"],
    ["Jean Dupont", null],
    ["", "Jean Dupont"],
  ])("%s et %s : la même personne", (a, b) => expect(sameSigner(a, b)).toBe(true));
  it.each([
    ["Jean Dupont", "Marie Dupont"],
    ["Jean Dupont", "Zoé Exemple"],
  ])("%s et %s : une autre personne", (a, b) => expect(sameSigner(a, b)).toBe(false));
});
