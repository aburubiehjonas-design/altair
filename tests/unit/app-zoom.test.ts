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

  it("une distance lue à l'écran est divisée par le zoom avant de déplacer ou de faire défiler", () => {
    const lire = (f: string) => readFileSync(`src/${f}`, "utf8");
    // AltairPDF : la page 10 demandée ouvrait la page 9.
    expect(lire("app/(app)/altair-pdf/reader.tsx")).toMatch(/getBoundingClientRect\(\)\.top\) \/ pageZoom\(el\) - 8/);
    expect(lire("components/ui/active-tab-in-view.tsx")).toContain("/ pageZoom(row)");
    expect(lire("app/(app)/idees/forms.tsx")).toContain("(e.clientX - r.left) / z");
    const bulle = lire("components/ui/explication-au-doigt-bulle.tsx");
    expect(bulle.match(/\) \/ z\}px/g)).toHaveLength(2);
    // La largeur de la fenêtre lue sur la racine est déjà à l'échelle de l'écran.
    expect(lire("lib/web/volets-flottants.ts")).not.toMatch(/clientWidth \* pageZoom/);
  });
});
