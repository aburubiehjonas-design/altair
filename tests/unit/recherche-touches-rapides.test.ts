import { describe, expect, it } from "vitest";
import { earlyKey } from "@/lib/shell/early-keys";

const type = (keys: readonly string[], start: string | null = "") =>
  keys.reduce<string | null>((typed, k) => earlyKey(typed, k).typed, start);

describe("lettres tapées pendant l'ouverture de Ctrl K (C08-191)", () => {
  it("garde toutes les lettres, accents et espaces compris, et corrige avec Retour arrière", () => {
    expect(type(["c", "r", "è", "m", "e", " ", "2"])).toBe("crème 2");
    expect(type(["n", "o", "x", "Backspace", "a"])).toBe("noa");
  });

  it("ne garde rien si la recherche ne s'ouvre pas, ou après Échap", () => {
    expect(earlyKey(null, "n")).toEqual({ typed: null, taken: false });
    expect(type(["n", "Escape", "o"])).toBeNull();
  });

  it("laisse les touches sans lettre au navigateur, sauf Entrée qui validerait la page derrière", () => {
    expect(earlyKey("a", "Shift")).toEqual({ typed: "a", taken: false });
    expect(earlyKey("a", "Dead")).toEqual({ typed: "a", taken: false });
    expect(earlyKey("a", "Enter")).toEqual({ typed: "a", taken: true });
  });
});
