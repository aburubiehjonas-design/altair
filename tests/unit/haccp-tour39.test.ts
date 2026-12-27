/** Tour 39 : aucune colonne cachée à droite sur un ordinateur portable, une tablette ou un téléphone (C01-271 à C01-273). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

describe("registres HACCP entiers à l'écran", () => {
  const css = read("haccp.css");

  it("C01-271 : le registre de refroidissement et le plan sanitaire se resserrent entre 1280 et 1535 px", () => {
    const portable = css.slice(css.indexOf("(min-width: 1280px) and (max-width: 1535.98px)"));
    expect(portable).toMatch(/table\[data-serre\] :is\(th, td\) \{ min-width: 0;/);
    expect(read("refroidissement/registre.tsx")).toContain("<table data-cartes data-serre");
    expect(read("pms/page.tsx")).toContain("data-serre");
  });

  it("C01-272 : au téléphone, les questions de l'arbre passent au-dessus du tableau", () => {
    const forms = read("pms/forms.tsx");
    expect(forms).toContain('<table data-arbre className="w-full text-sm">');
    expect(forms).toMatch(/text-muted sm:hidden">\{CCP_QUESTIONS_SHORT\.map/);
    expect(css).toMatch(/table\[data-arbre\] :is\(th, td\) \{ padding-inline: 0;/);
  });

  it("C01-273 : la semaine du suivi tient sur une petite tablette", () => {
    expect(read("suivi/page.tsx")).not.toContain("sm:min-w-[640px]");
  });
});
