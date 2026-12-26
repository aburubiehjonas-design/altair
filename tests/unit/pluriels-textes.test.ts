import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Journaux du serveur : lus par l'équipe technique, jamais affichés. */
const LOGS = /^src\/lib\/scheduler(?:-etapes-\w+)?\.ts$/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    return d.isDirectory() ? files(p) : /\.tsx?$/.test(d.name) ? [p] : [];
  });
}

describe("textes affichés", () => {
  it("un nombre est suivi du mot accordé (« 3 factures »), jamais de « facture(s) »", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      if (LOGS.test(f.replaceAll("\\", "/"))) continue;
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
          // « } facture(s) » : une valeur calculée puis un mot laissé au choix du lecteur → pluriel(n, "facture").
          if (/\} (?:[a-zà-ÿ'’-]+ ){0,3}[a-zà-ÿ-]{3,}\(s\)/i.test(line))
            bad.push(`${f}:${i + 1} ${line.trim().slice(0, 120)}`);
        });
    }
    expect(bad).toEqual([]);
  });
});
