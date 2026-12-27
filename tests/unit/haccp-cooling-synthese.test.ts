import { describe, expect, it } from "vitest";
import { dureesConnues } from "@/lib/haccp/cooling-synthese";

describe("synthèse du contrôleur : durées de refroidissement (C01-344)", () => {
  it("dit sur combien de refroidissements portent la médiane et la plus longue durée", () => {
    expect(dureesConnues({ done: 44, measured: 44 })).toBeNull();
    expect(dureesConnues({ done: 44, measured: 1 })).toBe("heure de passage sous la cible connue pour 1 sur 44");
    expect(dureesConnues({ done: 44, measured: 0 })).toBe("heure de passage sous la cible : donnée manquante");
  });
});
