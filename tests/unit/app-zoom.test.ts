import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Application plus compacte sur ordinateur (v0.359) : zoom limité au PC avec souris, dans l'application connectée. */
describe("zoom de l'application sur ordinateur", () => {
  const css = readFileSync("src/app/globals.css", "utf8");

  it("ne s'applique qu'avec souris, à partir de 1024 px, dans l'application connectée", () => {
    const block = css.slice(css.indexOf("@media (min-width: 1024px) and (hover: hover) and (pointer: fine)"));
    expect(block).toContain(":root:has(.app-grid) { --app-zoom: 0.85; zoom: var(--app-zoom); }");
    for (const l of css.split("\n").filter((x) => x.startsWith("@media") && x.includes("--app-zoom: 0."))) {
      expect(l).toMatch(/hover: hover\) and \(pointer: fine\)/);
      expect(l).toContain(":root:has(.app-grid)");
    }
  });

  it("compense les hauteurs plein écran", () => {
    expect(css).toContain(".min-h-dvh { min-height: calc(100dvh / var(--zoom-hauteur)); }");
    expect(css).toContain(":root:has(.app-grid) { --zoom-hauteur: var(--app-zoom); }");
    expect(css).toContain(".lg\\:h-dvh");
  });

  it("garde des facteurs entre 85 % et 90 %", () => {
    const values = [...css.matchAll(/--app-zoom: (0\.\d+)/g)].map((m) => Number(m[1]));
    expect(values).toEqual([0.85, 0.875, 0.9]);
  });
});
