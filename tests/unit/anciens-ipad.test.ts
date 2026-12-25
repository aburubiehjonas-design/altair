import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signalDelai } from "@/lib/web/signal-delai";

/**
 * Appli HACCP, tour 55 : iPad et iPhone restés en iOS 15 (Safari 15.4 est notre minimum, voir `browserslist`). Safari ne lit
 * « (?<= » et « (?<! » qu'à partir de la 16.4 : une seule de ces expressions rend tout le fichier illisible et l'écran ne répond plus.
 */
const lire = (f: string) => readFileSync(f, "utf8");
const importsDe = (f: string) =>
  [...lire(f).matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"|import\(\s*"([^"]+)"\s*\)/gm)].flatMap(
    (m) => {
      const nom = (m[1] ?? m[2])!;
      if (!nom.startsWith("@/") && !nom.startsWith(".")) return [];
      const base = nom.startsWith("@/") ? join("src", nom.slice(2)) : join(dirname(f), nom);
      return [".ts", ".tsx", "/index.ts", "/index.tsx"].map((x) => base + x).filter((x) => existsSync(x));
    },
  );

describe("anciens iPad (iOS 15)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("aucun écran HACCP ni tablette n'embarque une expression illisible par Safari 15", () => {
    const aVoir = globSync("src/{app/(app)/haccp,app/tablette,components,lib/web}/**/*.{ts,tsx}").filter((f) =>
      /^\s*"use client"/.test(lire(f)),
    );
    const vus = new Set(aVoir);
    const fautifs: string[] = [];
    while (aVoir.length) {
      const f = aVoir.pop()!;
      if (/\(\?<[=!]/.test(lire(f))) fautifs.push(f);
      for (const x of importsDe(f))
        if (!vus.has(x) && !/^\s*"use server"/.test(lire(x))) {
          vus.add(x);
          aVoir.push(x);
        }
    }
    expect(vus.size).toBeGreaterThan(200);
    expect(fautifs).toEqual([]);
  });

  it("sans color-mix, chaque couleur d'état garde un fond clair sous son texte", () => {
    const css = lire("src/app/globals.css");
    const secours = css.slice(css.indexOf("@supports not (color: color-mix"));
    for (const c of ["success", "warning", "danger", "info", "demo"])
      expect(secours).toMatch(new RegExp(`\\[class\\*=" bg-${c}/"\\]\\) \\{ background-color: rgb\\([^)]* / 0\\.1`));
  });

  it("le délai d'une requête marche sans AbortSignal.timeout", async () => {
    vi.stubGlobal("AbortSignal", {});
    const s = signalDelai(5);
    expect(s.aborted).toBe(false);
    await vi.waitFor(() => expect(s.aborted).toBe(true));
  });
});
