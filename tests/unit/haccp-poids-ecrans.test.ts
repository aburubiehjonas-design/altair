import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Fichier du dépôt désigné par un import, ou null (paquet npm, style). */
const trouver = (depuis: string, nom: string) => {
  const base = nom.startsWith("@/")
    ? resolve("src", nom.slice(2))
    : nom.startsWith(".")
      ? resolve(dirname(depuis), nom)
      : null;
  if (!base) return null;
  return [".ts", ".tsx", "/index.ts"].map((e) => base + e).find((f) => existsSync(f)) ?? null;
};
const cache = new Map<string, string[]>();
/** Fichiers téléchargés avec celui-ci : ni les types, ni les actions du serveur. */
function amene(f: string): string[] {
  const vu = cache.get(f);
  if (vu) return vu;
  const src = readFileSync(f, "utf8");
  const suite: string[] = [];
  if (!/^\s*(\/\*[\s\S]*?\*\/\s*)?"use server"/.test(src))
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)([^;]*?)\s*from\s*"([^"]+)"/g)) {
      const noms = m[1]!.trim();
      if (
        /^\{[^}]*\}$/.test(noms) &&
        noms
          .slice(1, -1)
          .split(",")
          .every((x) => !x.trim() || /^\s*type\b/.test(x))
      )
        continue;
      const g = trouver(f, m[2]!);
      if (g) suite.push(g);
    }
  cache.set(f, suite);
  return suite;
}
function chemin(depart: string, cible: string): string[] | null {
  const vus = new Set([depart]);
  const file = [[depart]];
  for (let c = file.shift(); c; c = file.shift()) {
    const f = c.at(-1)!;
    if (f === cible) return c.map((x) => x.replace(`${resolve("src")}/`, ""));
    for (const g of amene(f))
      if (!vus.has(g)) {
        vus.add(g);
        file.push([...c, g]);
      }
  }
  return null;
}
const ecrans = globSync("src/{app/(app)/haccp,components/haccp,components/shell}/**/*.{ts,tsx}")
  .map((f) => resolve(f))
  .filter((f) => /^"use client"/.test(readFileSync(f, "utf8")));

describe("poids des écrans HACCP (appli HACCP, tour 233)", () => {
  // Le serveur juge les valeurs : un écran prend `cooling-avis`, `usages-dates` ou `heure-paris`, pas le calcul (tour 236).
  it.each([
    ["tout le calcul financier", "lib/finance/index.ts"],
    ["les règles de la pointeuse", "lib/team/clock.ts"],
    ["le calcul décimal", "lib/finance/decimal.ts"],
  ])("aucun écran ne télécharge %s", (_, cible) => {
    expect(ecrans.length).toBeGreaterThan(40);
    const lourds = ecrans.flatMap((e) => chemin(e, join(resolve("src"), cible))?.join(" → ") ?? []);
    expect(lourds).toEqual([]);
  });

  it("l'écran d'erreur, téléchargé d'avance sur chaque page, n'emporte pas les champs de saisie", () => {
    const erreur = resolve("src/components/shell/module-error.tsx");
    expect(chemin(erreur, resolve("src/components/ui/primitives.tsx"))).toBeNull();
  });
});
