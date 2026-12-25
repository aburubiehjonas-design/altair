import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../next.config";

/**
 * C12-124 : le lecteur de PDF est un texte de programme lancé à part. Next.js ne suit pas ses `import()` : chaque
 * bibliothèque qu'il charge doit être ajoutée à la main au serveur construit, sinon aucun PDF n'est lu en production.
 */
describe("bibliothèques lancées hors du code compilé", () => {
  const programme = readFileSync("src/lib/files/pdf-sandbox.ts", "utf8").match(/const CHILD = `([\s\S]*?)\n`;/)![1]!;
  const bibliotheques = [...programme.matchAll(/import\("([^"]+)"\)/g)].map((m) => m[1]!);

  it("sont copiées dans l'image de production, et l'image vérifie qu'elles se chargent", () => {
    expect(bibliotheques).toEqual(["unpdf"]);
    const copiees = Object.values(config.outputFileTracingIncludes ?? {}).flat();
    const dockerfile = readFileSync("Dockerfile", "utf8");
    for (const b of bibliotheques) {
      expect(copiees.some((c) => c.startsWith(`./node_modules/${b}/`))).toBe(true);
      expect(dockerfile).toContain(`import("${b}")`);
    }
  });
});
