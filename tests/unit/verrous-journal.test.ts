import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * K-806 (v0.825, règle v0.864) : `audit_log` référence `users` et `organizations`. Le déclencheur de chaîne prend un verrou par
 * organisation, puis la clé étrangère demande un verrou KEY SHARE sur la ligne du compte ou de l'organisation.
 * Un `FOR UPDATE` sur ces lignes bloque ce KEY SHARE : deux connexions simultanées s'interbloquaient (« deadlock »).
 * Seul `FOR NO KEY UPDATE` est permis sur ces deux tables (il sérialise autant, sans bloquer les clés étrangères).
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe("Verrous compatibles avec le journal d'audit", () => {
  it("aucun FOR UPDATE sur users ni organizations", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/\.for\("update"\)/g)) {
        const before = s.slice(Math.max(0, m.index - 400), m.index);
        const from = [...before.matchAll(/\.from\(([^)]+)\)/g)].pop()?.[1] ?? "";
        if (/schema\.(users|organizations)\b/.test(from)) bad.push(`${f}:${s.slice(0, m.index).split("\n").length}`);
      }
      for (const m of s.matchAll(/schema\.(users|organizations)\}[^`]*\bfor update\b/g))
        bad.push(`${f}:${s.slice(0, m.index).split("\n").length}`);
      // Requêtes écrites à la main (suppression d'une société ou d'un restaurant, audit 360° C07-027).
      for (const m of s.matchAll(/FROM (users|organizations)\b[^`]*\bFOR UPDATE\b/gi))
        bad.push(`${f}:${s.slice(0, m.index).split("\n").length}`);
    }
    expect(bad).toEqual([]);
  });
});
