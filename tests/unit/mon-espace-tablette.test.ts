import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Appli Planning, tours 23 et 25 : à côté du menu, deux colonnes sur tablette coupaient formulaires, tableau et signature. */
describe("Mon espace sur tablette", () => {
  it.each(["absences", "heures", "signature"])("%s : une seule colonne sous 1280 px", (page) => {
    const src = readFileSync(`src/app/mon-planning/${page}/page.tsx`, "utf8");
    expect(src).toContain("xl:grid-cols-2");
    expect(src).not.toMatch(/\b(sm|md|lg):grid-cols-/);
  });
});
