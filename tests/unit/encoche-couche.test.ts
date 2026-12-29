import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Audit 360 chantier 11, tour 159 (C11-199) : iPhone couché, l'encoche couvrait le bord des barres et des volets. */
describe("iPhone couché : rien sous l'encoche", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const regle = css.split("\n").find((l) => l.startsWith("nav.fixed.inset-x-0.bottom-0")) ?? "";

  it("les barres du bas et les fenêtres gardent la place de l'encoche des deux côtés", () => {
    expect(regle).toContain("border-left-width: env(safe-area-inset-left)");
    expect(regle).toContain("border-right-width: env(safe-area-inset-right)");
    expect(css).toMatch(/\[data-tiroir\] > div\.fixed \{ width: calc\(.*safe-area-inset-left/);
    expect(readFileSync("src/app/decouvrir/site.css", "utf8")).toMatch(/\.st-head, \.st-menu-in \{ padding-left: env/);
  });

  it("une nouvelle barre collée en bas est un nav ou un div, donc couverte par la règle", () => {
    const lignes = execSync(
      `grep -rnE -B4 'className="[^"]*fixed inset-x-0 bottom-0' src/app src/components --include=*.tsx | grep -v "page-help-panel\\|components/site"`,
      { encoding: "utf8" },
    );
    const balises = lignes
      .split("--\n")
      .map((bloc) => [...bloc.matchAll(/<([a-zA-Z]+)(?=[\s>]|$)/gm)].at(-1)?.[1])
      .filter(Boolean);
    expect(balises.length).toBeGreaterThan(4);
    expect(balises.filter((b) => b !== "nav" && b !== "div")).toEqual([]);
  });
});
