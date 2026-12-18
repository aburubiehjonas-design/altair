import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const layout = () => readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");

describe("Zoom (UX-14, WEB-06) : rendu au site et aux applications des stores, bloqué sur tablettes appairées", () => {
  it("la fenêtre n'est bloquée que pour une tablette appairée (audit ChatGPT WEB-06 : zoom rendu aux applications)", () => {
    const l = layout();
    expect(l).not.toMatch(/export const viewport/);
    expect(l).not.toMatch(/AltairApp\\\//);
    expect(l).toMatch(/altair_tablet/);
    expect(l).toMatch(/\? \{ \.\.\.base, maximumScale: 1, userScalable: false \} : base/);
  });
  it("double-tap désactivé partout, pincement bloqué pour Safari seulement là où le zoom l'est", () => {
    expect(readFileSync(path.join(root, "src/app/globals.css"), "utf8")).toMatch(
      /html \{ touch-action: manipulation; \}/,
    );
    expect(layout()).toContain("{locked && <NoZoom />}");
    const c = readFileSync(path.join(root, "src/components/shell/no-zoom.tsx"), "utf8");
    expect(c).toContain('"gesturestart"');
    expect(c).toContain("e.touches.length > 1");
  });
});
