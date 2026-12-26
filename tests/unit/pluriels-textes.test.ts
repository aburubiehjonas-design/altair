import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accord, pluriel } from "@/lib/format/pluriel";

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

  it("ce qui suit le nombre s'accorde aussi : « 1 facture … non comptée », jamais « 1 facture … non comptées » (C08-218)", () => {
    const bad: string[] = [];
    // Un `pluriel(…)` suivi, sans autre valeur ni autre phrase, d'un participe ou d'un verbe laissé au pluriel.
    const loose =
      /pluriel\((?:[^()]|\([^()]*\))*\)\}[^`${}.;?]*?(?::| non| et| \(|habituelle|ALTAIR) ?(?:sont |non )?(?:compté|conservé|exclu|lu|ignoré|noté)e?s\b/;
    for (const f of files("src"))
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          // « (heures non comptées) » : le participe suit un autre nom que celui du nombre.
          if (loose.test(line.replaceAll(/heures? (?:pointées )?non comptées/g, "")))
            bad.push(`${f}:${i + 1} ${line.trim().slice(0, 160)}`);
        });
    expect(bad).toEqual([]);
  });

  it("accord : 0 et 1 au singulier, au pluriel à partir de 2", () => {
    expect([0, 1, 2].map((n) => `${pluriel(n, "facture")} non ${accord(n, "comptée")}`)).toEqual([
      "0 facture non comptée",
      "1 facture non comptée",
      "2 factures non comptées",
    ]);
    expect(accord(3, "existe", "existent")).toBe("existent");
  });
});
