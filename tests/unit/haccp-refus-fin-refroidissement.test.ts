import { expect, it } from "vitest";
import { refusFinRefroidissement } from "@/lib/haccp/corrective-text";

it("fin de refroidissement refusée : la raison d'abord, puis ce qu'il faut écrire (C01-499)", () => {
  const chaud = { objectifAtteint: false, objectif: "8.0", delai: "1 h" };
  expect(refusFinRefroidissement("", chaud)).toMatch(/^Le plat n'est pas descendu sous 8 °C : pour terminer, écrivez/);
  expect(refusFinRefroidissement(" ", { ...chaud, objectifAtteint: true })).toMatch(/^Le délai de 1 h est dépassé/);
  expect(refusFinRefroidissement("ok", chaud)).toMatch(/^Action corrective : /);
  expect(refusFinRefroidissement("Plat jeté à la poubelle", chaud)).toBeNull();
});
