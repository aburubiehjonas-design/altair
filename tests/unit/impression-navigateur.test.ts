import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** C11-130 : page imprimée depuis le navigateur. Les colonnes hors de la feuille disparaissaient (dimanche du planning). */
const css = readFileSync("src/app/globals.css", "utf8");
const debut = css.indexOf("@media print {\n  :root");
const bloc = css.slice(debut, css.indexOf("\n}\n", debut));

describe("imprimer depuis le navigateur", () => {
  it("ne laisse aucune zone défilante couper un tableau ou une liste", () => {
    const regle = bloc.split("\n").find((l) => l.includes(".overflow-x-auto")) ?? "";
    for (const c of [".overflow-auto", ".overflow-y-auto", ".overflow-hidden:has(table)"]) expect(regle).toContain(c);
    expect(regle).toContain("overflow: visible; max-height: none;");
  });

  it("annule la réduction de l'ordinateur et cache la barre du téléphone", () => {
    expect(bloc).toContain(":root:has(.app-grid) { zoom: 1 !important; }");
    expect(bloc).toContain("nav.fixed { display: none; }");
  });

  it("couche la feuille pour les tableaux à un jour par colonne, qui existent toujours", () => {
    expect(css).toContain("@page paysage { size: A4 landscape; }");
    const regle = bloc.split("\n").find((l) => l.includes("page: paysage")) ?? "";
    const sources = [
      "src/app/(app)/rh/presence/page.tsx",
      "src/app/(app)/planning/month-view.tsx",
      "src/app/(app)/planning/week-table.tsx",
    ].map((f) => readFileSync(f, "utf8"));
    const reperes = [...regle.matchAll(/\[(data-[a-z-]+)\]/g)].map((m) => m[1]!);
    expect(reperes).toHaveLength(4);
    for (const r of reperes) expect(sources.some((s) => s.includes(r))).toBe(true);
  });
});
