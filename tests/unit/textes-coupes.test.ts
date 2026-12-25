import { readFileSync, globSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("textes coupés à deux ou trois lignes (audit 360°, chantier 08, tour 42)", () => {
  it("jamais `block` avec `line-clamp` : il annule la coupe, une tâche faisait cinq lignes au téléphone", () => {
    const bad = globSync("src/**/*.tsx").flatMap((f) =>
      (readFileSync(f, "utf8").match(/["`][^"`\n]*["`]/g) ?? [])
        .filter((c) => /(?:^|["`\s])line-clamp-\d/.test(c) && /["`\s]block(?=["`\s])/.test(c))
        .map((c) => `${f} : ${c}`),
    );
    expect(bad).toEqual([]);
  });
});
