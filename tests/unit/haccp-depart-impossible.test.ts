import { describe, expect, it } from "vitest";
import { avisDepartRefroidissement, avisDepartRemise } from "@/lib/haccp/cooling-avis";

/** Tour 199 : l'écran disait « le chrono part quand même » pour un départ que l'enregistrement refuse (C01-498). */
describe("température de départ, dite pendant la saisie", () => {
  it("refroidissement : même limite que le refus à l'enregistrement", () => {
    expect(avisDepartRefroidissement(7, "10.0")).toMatch(/^Déjà sous 10\s°C\s: rien à refroidir/);
    expect(avisDepartRefroidissement(10, "10.0")).toMatch(/le chrono part quand même/);
    expect(avisDepartRefroidissement(7, "3.0")).toMatch(/le chrono part quand même/);
    expect(avisDepartRefroidissement(2.9, "3.0")).toMatch(/^Déjà sous 3\s°C/);
    expect(avisDepartRefroidissement(63, "10")).toBeNull();
    expect(avisDepartRefroidissement(NaN, "10")).toBeNull();
  });
  it("remise en température : 63 °C ou plus se dit tout de suite", () => {
    expect(avisDepartRemise(62.9)).toBeNull();
    expect(avisDepartRemise(NaN)).toBeNull();
    expect(avisDepartRemise(70)).toMatch(/^Déjà à 63\s°C ou plus/);
  });
});
