import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// K-135 (v0.99, ADR-110) : chaque route qui remet un fichier généré confidentiel l'inscrit au journal AVANT la réponse.
const ROUTES: [string, string][] = [
  ["rapports/pdf/route.ts", "generated_report"],
  ["rapports/fermeture/pdf/route.ts", "generated_report"],
  ["rapports/export/[code]/route.ts", "data_export"],
  ["equipe/[id]/document/route.ts", "generated_hr_document"],
  ["pointeuse/paie/export/route.ts", "data_export"],
  ["equipe/registre/route.ts", "data_export"],
  ["clients/export/route.ts", "data_export"],
];

describe("routes de fichiers générés journalisées", () => {
  it.each(ROUTES)("%s inscrit « %s » avant de répondre", (file, source) => {
    const src = readFileSync(path.join(process.cwd(), "src/app/(app)", file), "utf8");
    expect(src).toContain(`source: "${source}"`);
    const log = src.indexOf("await logGeneratedDownload(");
    expect(log).toBeGreaterThan(-1);
    // Chaque réponse portant le fichier vient après une inscription.
    const responses = [...src.matchAll(/return new Response\((Buffer\.from\(bytes\)|body)/g)].map((m) => m.index!);
    expect(responses.length).toBeGreaterThan(0);
    for (const at of responses) expect(src.lastIndexOf("await logGeneratedDownload(", at)).toBeGreaterThan(-1);
    expect(src).toContain("requestIp(req)");
  });
  it("export XLSX et CSV des rapports : deux inscriptions", () => {
    const src = readFileSync(path.join(process.cwd(), "src/app/(app)/rapports/export/[code]/route.ts"), "utf8");
    expect(src.match(/await logGeneratedDownload\(/g)).toHaveLength(2);
  });
});
