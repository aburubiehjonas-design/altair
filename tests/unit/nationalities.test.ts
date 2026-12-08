import { describe, expect, it } from "vitest";
import { NATIONALITIES, canonicalNationality } from "@/lib/team/nationalities";

describe("nationalités en liste (v0.283)", () => {
  it("France en premier, pas de doublon, saisie ramenée à la liste", () => {
    expect(NATIONALITIES[0]).toEqual(["France", "française"]);
    expect(new Set(NATIONALITIES.map(([c]) => c)).size).toBe(NATIONALITIES.length);
    expect(canonicalNationality("Française")).toBe("française");
    expect(canonicalNationality("francaise")).toBe("française");
    expect(canonicalNationality("Algérie")).toBe("algérienne");
    expect(canonicalNationality("Francais")).toBeNull();
    expect(canonicalNationality("")).toBeNull();
  });
});
