import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

describe("HACCP sans les autres modules", () => {
  it("C01-184 : aucun lien vers les fiches techniques quand Menus est fermé au restaurant", () => {
    expect(page("allergenes/page.tsx")).toMatch(/const canFix =[^;]*!pathHidden\("\/menus"/);
  });
  it("C01-185 : les jours fermés ne se cochent que si « Jours fixes » est choisi", () => {
    const s = page("heures/jours.tsx");
    expect(s).toMatch(/className="hidden [^"]*\[data-choix=fixe\]:checked[^"]*:block" data-jours-fermes/);
    expect(s).toContain('sansPlanning ? "Tous les jours" : "Selon le planning"');
  });
});
