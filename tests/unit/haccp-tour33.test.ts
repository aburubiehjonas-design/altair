import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (f: string) => readFileSync(`src/app/(app)/haccp/${f}`, "utf8");

describe("registres HACCP, tour 33", () => {
  it("C01-249 : l'historique des listes ne montre « non » et « non évalué » que s'il y en a", () => {
    const src = page("checklists/page.tsx");
    expect(src).toContain("{r.noCount > 0 && ");
    expect(src).toContain("{r.naCount > 0 && ");
  });
  it("C01-250 : aucune ligne d'historique ne peut commencer par un point de séparation", () => {
    for (const f of ["historique/page.tsx", "temperatures/page.tsx"]) expect(page(f)).not.toMatch(/<span>· \{/);
  });
});
