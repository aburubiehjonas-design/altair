import { expect, it } from "vitest";
import { virguleOubliee } from "@/lib/haccp/virgule-oubliee";

it("propose la virgule quand elle explique la valeur (tour 154)", () => {
  expect(virguleOubliee("35", "0", "4")).toBe("3,5");
  expect(virguleOubliee("30", "0", "4")).toBe("3,0");
});
it("ne met jamais en doute une panne possible ni une valeur dans la plage", () => {
  for (const t of ["12", "18", "3", "3,5", "45", "", "abc", "999"]) expect(virguleOubliee(t, "0", "4")).toBeNull();
  // Hors des limites de l'appareil : déjà refusée comme impossible.
  expect(virguleOubliee("-180", "-25", "-18")).toBeNull();
  expect(virguleOubliee("70", "63", null)).toBeNull();
});
