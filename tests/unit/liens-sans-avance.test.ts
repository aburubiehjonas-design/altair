import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("liens jamais demandés en avance (audit vitesse, C10-151)", () => {
  it("le correctif vise la version de Next installée", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(Object.keys(pkg.pnpm.patchedDependencies)).toContain(`next@${pkg.dependencies.next}`);
  });
  it("sans `prefetch` écrit sur le lien, Next ne demande rien au serveur avant le toucher", () => {
    for (const f of ["dist/client/app-dir/link.js", "dist/esm/client/app-dir/link.js"])
      expect(readFileSync(`node_modules/next/${f}`, "utf8"), f).toMatch(/prefetch: prefetchProp = false,/);
  });
});
