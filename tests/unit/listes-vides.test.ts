import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Audit 360°, Aide, tour 15 : une liste vide dit pourquoi elle l'est ou quoi faire, jamais un titre seul. */
const fichiers = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? fichiers(join(dir, d.name)) : d.name.endsWith(".tsx") ? [join(dir, d.name)] : [],
  );
/** Complété tout seul par EmptyState. */
const COMPLETE_SEUL = /title="Aucun établissement( accessible)?"/;

describe("listes vides", () => {
  it("chaque EmptyState a une phrase ou un bouton sous son titre (hors pages internes /plateforme)", () => {
    const nus = fichiers("src").flatMap((f) => {
      if (f.includes("/plateforme/")) return [];
      const t = readFileSync(f, "utf8");
      return [...t.matchAll(/<EmptyState\b((?:(?!<EmptyState|\/>|<\/)[\s\S])*?)\/>/g)]
        .map((m) => m[1]!)
        .filter((b) => !/\baction=/.test(b) && !COMPLETE_SEUL.test(b))
        .map((b) => `${f} : ${b.replace(/\s+/g, " ").trim()}`);
    });
    expect(nus).toEqual([]);
  });
});
