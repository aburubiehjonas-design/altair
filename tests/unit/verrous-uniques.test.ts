/** Un numéro de verrou PostgreSQL ne sert qu'à un traitement : partagé, l'un attend l'autre sans raison (C14-160). */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });

describe("verrous PostgreSQL", () => {
  it("chaque numéro de verrou est écrit une seule fois", () => {
    const keys = files("src").flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/const \w*LOCK_KEY = ([\d_]+);/g)].map((m) => m[1]!.replaceAll("_", "")),
    );
    expect(keys.length).toBeGreaterThan(4);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });
});
