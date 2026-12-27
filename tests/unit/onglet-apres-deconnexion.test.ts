/** Audit 360°, chantier 08, tour 70 : l'onglet oublié ne montre plus les chiffres après une déconnexion. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CLE_COMPTE, compteChange, suiteOnglet } from "@/lib/web/onglet-du-compte";

const MOI = "u1:o1";
describe("onglet resté ouvert", () => {
  it("vérifie au départ ou à l'arrivée d'un autre compte, pas pour un autre restaurant du même compte", () => {
    expect(compteChange(CLE_COMPTE, null, MOI)).toBe(true);
    expect(compteChange(CLE_COMPTE, "u2:o1|", MOI)).toBe(true);
    expect(compteChange(CLE_COMPTE, "u1:o1|resto-2", MOI)).toBe(false);
    expect(compteChange("altair-nav", null, MOI)).toBe(false);
  });
  it("se recharge si la personne est partie, sauf saisie en cours ou simple changement de société", () => {
    expect(suiteOnglet(MOI, null, false)).toBe("recharger");
    expect(suiteOnglet(MOI, "u2:o1", false)).toBe("recharger");
    expect(suiteOnglet(MOI, null, true)).toBe("message");
    expect(suiteOnglet(MOI, "u2:o1", true)).toBe("message");
    expect(suiteOnglet(MOI, "u1:o2", false)).toBe("message");
    expect(suiteOnglet(MOI, MOI, false)).toBe("rien");
  });
  it("la déconnexion prévient les autres onglets", () => {
    expect(readFileSync("src/lib/pwa/effacer-copies.ts", "utf8")).toContain("removeItem(CLE_COMPTE)");
  });
});
