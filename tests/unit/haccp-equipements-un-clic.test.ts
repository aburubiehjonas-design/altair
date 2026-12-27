import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("appli HACCP, tour 86 : au téléphone, l'ajout « En un clic » passe avant le long formulaire", () => {
  const page = readFileSync("src/app/(app)/haccp/equipements/page.tsx", "utf8");
  // Le formulaire ne passe devant que pour une modification : sinon il garde sa place, son message et reste ouvert.
  expect(page).toContain("const addFirst = Boolean(editing);");
  expect(page.indexOf("<StarterEquipment")).toBeLessThan(page.indexOf("{!addFirst && formulaire}"));
  expect(page.indexOf("<StarterEquipment")).toBeGreaterThan(-1);
});
