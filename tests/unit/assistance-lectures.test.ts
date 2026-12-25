import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit 360°, chantier 13, tour 51 : une trace de lecture nomme qui lit vraiment, l'administrateur ALTAIR pendant une assistance.
describe("traces de lecture", () => {
  it("tout fichier remis et toute page sensible passent par lecteurReel", () => {
    const fichiers = readdirSync("src/lib/services", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => [f, readFileSync(`src/lib/services/${f}`, "utf8")] as const)
      .filter(([f, code]) => /insert\(schema\.fileDownloads\)/.test(code) || f.endsWith("sensitive-views.ts"));
    expect(fichiers.length).toBeGreaterThan(8);
    expect(fichiers.filter(([, code]) => !code.includes("lecteurReel(ctx)")).map(([f]) => f)).toEqual([]);
  });
});
