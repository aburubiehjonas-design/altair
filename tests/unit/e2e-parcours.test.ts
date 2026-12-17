import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- module JavaScript des parcours e2e, sans déclaration de types
import { selectModules } from "../e2e/lib.mjs";

/** Parcours de bout en bout rangés par module (lot 6 de l'audit du code, v0.488). */
const DIR = "tests/e2e/parcours";
const modules = readdirSync(DIR)
  .filter((f) => f.endsWith(".mjs"))
  .map((f) => f.replace(/\.mjs$/, ""))
  .sort();

describe("parcours e2e par module", () => {
  it("un fichier par module, numéroté, chacun avec au moins un scénario et une fonction « parcours »", () => {
    expect(modules.length).toBeGreaterThanOrEqual(13);
    for (const m of modules) {
      expect(m).toMatch(/^\d{2}-[a-z-]+$/);
      const src = readFileSync(`${DIR}/${m}.mjs`, "utf8");
      expect(src).toMatch(/export default async function parcours\(/);
      expect(src).toMatch(/await step\(\s*"/);
    }
  });

  it("aucun nom de scénario en double (le rapport JUnit les identifie par leur nom)", () => {
    const names = modules.flatMap((m) =>
      [...readFileSync(`${DIR}/${m}.mjs`, "utf8").matchAll(/await step\(\s*"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]),
    );
    expect(names.length).toBeGreaterThanOrEqual(94);
    expect(new Set(names).size).toBe(names.length);
  });

  it("relance ciblée : par nom ou préfixe, dépendances ajoutées, ordre conservé", () => {
    expect(selectModules(modules, undefined)).toEqual(modules);
    expect(selectModules(modules, "06")).toEqual(["06-haccp"]);
    expect(selectModules(modules, "haccp,01")).toEqual(["01-acces", "06-haccp"]);
    expect(selectModules(modules, "05-inscription-appareils")).toEqual([
      "03-achats-stocks",
      "05-inscription-appareils",
    ]);
    expect(selectModules(modules, "13")).toEqual(["04-equipe-planning", "13-service-rh-mobile"]);
    expect(selectModules(modules, "inconnu")).toEqual([]);
  });
});
