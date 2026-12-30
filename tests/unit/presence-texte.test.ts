import { describe, expect, it } from "vitest";
import { presenceTexte } from "@/lib/team/presence-texte";

const s = (hour: number, count: number, open = 0) => ({ hour, count, open });

describe("« Présents par heure » lu à voix haute (tour 240)", () => {
  it("réunit les heures au même effectif, dit les creux et les shifts à pourvoir", () => {
    expect(presenceTexte([s(10, 2), s(11, 3), s(12, 3), s(13, 0), s(14, 1, 2)])).toBe(
      "de 10 h à 11 h, 2 présents ; de 11 h à 13 h, 3 présents ; de 13 h à 14 h, personne ; de 14 h à 15 h, 1 présent, 2 à pourvoir",
    );
  });
  it("un service de nuit passe minuit", () => {
    expect(presenceTexte([s(23, 1), s(24, 1), s(25, 1)])).toBe("de 23 h à 2 h, 1 présent");
    expect(presenceTexte([])).toBe("");
  });
});
