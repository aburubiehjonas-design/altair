import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");

describe("Zoom impossible sur téléphone et tablette (v0.258)", () => {
  it("la fenêtre est bloquée à l'échelle 1", () => {
    const layout = readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
    expect(layout).toMatch(/viewport: Viewport = \{[^}]*maximumScale: 1, userScalable: false/);
  });
  it("double-tap désactivé et pincement bloqué pour Safari", () => {
    expect(readFileSync(path.join(root, "src/app/globals.css"), "utf8")).toMatch(/html \{ touch-action: manipulation; \}/);
    const layout = readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
    expect(layout).toContain("<NoZoom />");
    const c = readFileSync(path.join(root, "src/components/shell/no-zoom.tsx"), "utf8");
    expect(c).toContain('"gesturestart"');
    expect(c).toContain("e.touches.length > 1");
  });
});
