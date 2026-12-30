import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fichierPerduScript, PAGE_INCOMPLETE } from "@/lib/web/fichier-perdu";

describe("fichier de la page perdu en route (C12-395)", () => {
  it("le script est valide et passe avant tous les autres : une perte plus tôt ne serait pas vue", () => {
    expect(() => new Function(fichierPerduScript)).not.toThrow();
    expect(fichierPerduScript).toContain(PAGE_INCOMPLETE);
    const page = readFileSync("src/app/layout.tsx", "utf8");
    const scripts = [...page.matchAll(/__html: (\w+)/g)].map((m) => m[1]);
    expect(scripts[0]).toBe("fichierPerduScript");
  });
});
