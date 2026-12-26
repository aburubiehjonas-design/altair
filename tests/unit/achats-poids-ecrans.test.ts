import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Audit 360° Achats, C03-259 : la fiche fournisseur et la fiche produit faisaient télécharger 109 Ko de bibliothèque de
 * validation (zod) pour un simple contrôle de SIRET ou de TVA. Un écran d'Achats ne doit plus l'atteindre par ses imports.
 */
const texts = new Map<string, string>();
const text = (f: string) => {
  if (!texts.has(f)) texts.set(f, readFileSync(f, "utf8"));
  return texts.get(f)!;
};
const directive = (f: string, d: string) => new RegExp(`^(?:\\s|/\\*[\\s\\S]*?\\*/|//[^\\n]*\\n)*"${d}"`).test(text(f));
const resolve = (from: string, spec: string) => {
  const base = spec.startsWith("@/")
    ? join("src", spec.slice(2))
    : spec.startsWith(".")
      ? normalize(join(dirname(from), spec))
      : null;
  return base ? [".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => base + e).find((f) => existsSync(f)) : undefined;
};
const IMPORT = /^(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["']/gm;

/** Chemin d'imports jusqu'à zod, ou null. Une action « use server » reste sur le serveur. */
function wayToZod(start: string): string[] | null {
  const parent = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (let f = queue.shift(); f; f = queue.shift()) {
    if (f !== start && directive(f, "use server")) continue;
    for (const [, names, spec] of text(f).matchAll(IMPORT)) {
      if (/^\{\s*(type\s+\w+(\s+as\s+\w+)?,?\s*)+\}$/.test(names!)) continue;
      if (spec === "zod") {
        const way: string[] = [];
        for (let x: string | null | undefined = f; x; x = parent.get(x)) way.unshift(x);
        return way;
      }
      const next = resolve(f, spec!);
      if (next && !parent.has(next)) {
        parent.set(next, f);
        queue.push(next);
      }
    }
  }
  return null;
}

describe("poids des écrans d'Achats", () => {
  const screens = ["achats", "fournisseurs", "stocks"].flatMap((dir) =>
    (readdirSync(`src/app/(app)/${dir}`, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => `src/app/(app)/${dir}/${f}`)
      .filter((f) => directive(f, "use client")),
  );
  it("aucun écran ne télécharge la bibliothèque de validation", () => {
    expect(screens.length).toBeGreaterThan(30);
    expect(screens.map(wayToZod).filter(Boolean)).toEqual([]);
  });
});
