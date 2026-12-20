import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Audit de propreté du 20/12/2026, lot 4 « Serveur et GitHub » (v0.646). */
describe("serveur et GitHub", () => {
  it("PR-05 : 5 versions de l'application, 2 des outils (2,4 Go chacune) gardées sur le serveur", () => {
    const sh = readFileSync("deploy/prune-images.sh", "utf8");
    expect(sh).toContain('KEEP_APP="${1:-5}"; KEEP_TOOLS="${2:-2}"');
    expect(readFileSync("deploy/deploy.sh", "utf8")).toContain("./prune-images.sh 5 ");
  });
  it("PR-06 : l'étiquette de version est posée même quand main reprend les tests de la branche", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const job = ci.slice(ci.indexOf("\n  etiquette:"), ci.indexOf("\n  etiquette:") + 600);
    expect(job).toContain("needs: deploy");
    expect(job).toContain("needs.deploy.result == 'success'");
  });
});
