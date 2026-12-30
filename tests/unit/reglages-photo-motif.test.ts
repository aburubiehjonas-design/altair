import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** C07-131 : le motif était affiché avec les trois choix, et perdu sans un mot hors « À chaque pointage ». */
describe("Réglages de la borne : motif de la photo", () => {
  const page = readFileSync("src/app/(app)/pointeuse/reglages/page.tsx", "utf8");
  const motif = page.slice(page.indexOf("data-photo-motif") - 160, page.indexOf('name="photoReason"'));

  it("n'apparaît que pour le choix qui le demande", () => {
    expect(motif).toMatch(/className="[^"]*\bhidden\b[^"]*\[form:has\(\[data-choix=toujours\]:checked\)_&\]:block/);
  });

  it("le service refuse toujours « À chaque pointage » sans motif", () => {
    const service = readFileSync("src/lib/services/team/clock-preuves.ts", "utf8");
    expect(service).toMatch(/mode === "toujours" && why\.length < 10/);
  });
});
