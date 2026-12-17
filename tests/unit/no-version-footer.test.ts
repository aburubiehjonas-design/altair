import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Jonas (16/12/2026) : ne jamais afficher la version en bas des pages (app, site, applis, connexion). */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) ? [p] : [];
  });
}

describe("Aucun numéro de version en bas des pages", () => {
  it("aucun <footer> ni pied de page ne cite la version", () => {
    const offenders: string[] = [];
    for (const f of [...files("src/app"), ...files("src/components")]) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/<footer[\s\S]*?<\/footer>/g))
        if (/CURRENT_RELEASE|RELEASES|\bversion\b/i.test(m[0])) offenders.push(f);
      if (/footer\.tsx$/.test(f) && /CURRENT_RELEASE/.test(src)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });
});
