/** Tour 43 : au téléphone, un registre HACCP se lit à la suite, sans répéter le nom de chaque colonne (C01-276, C01-277). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

describe("registres lus à la suite au téléphone (C01-276)", () => {
  const css = read("haccp.css");

  it("une valeur vide reste cachée : sa règle passe après celle de la lecture à la suite", () => {
    expect(css.indexOf("> td[data-suite] {")).toBeGreaterThan(css.indexOf("> td[data-label]::before {"));
    expect(css.indexOf("> td[data-vide],")).toBeGreaterThan(css.indexOf("> td[data-suite] {"));
  });

  it.each(["huiles", "checklists", "receptions", "temperatures-produit"])("%s", (page) => {
    const cells = read(`${page}/page.tsx`).match(/<td\s[^>]*data-label=[^>]*/g)!;
    expect(cells.length).toBeGreaterThan(2);
    for (const c of cells) expect(c).toMatch(/data-suite=|data-etat/);
  });

  it("une valeur ambiguë garde son mot : pourcentage de composés polaires, départ et fin", () => {
    expect(read("huiles/page.tsx")).toContain('data-suite="polaires "');
    expect(read("temperatures-produit/page.tsx")).toContain('data-suite="départ "');
    expect(read("temperatures-produit/page.tsx")).toContain('data-suite="fin "');
  });
});

it("C01-277 : une liste de contrôle et son résultat sont alignés sous le fil d'Ariane", () => {
  for (const p of ["checklists/[id]/page.tsx", "checklists/resultats/[id]/page.tsx"])
    expect(read(p)).not.toContain("mx-auto max-w-");
});
