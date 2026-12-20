import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Audit de propreté du 20/12/2026 (PR-09) : la pile technique annoncée dans ARCHITECTURE.md est celle du dépôt.
 * Une mise à jour de dépendance qui oublie la documentation fait échouer ce test.
 */
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const doc = readFileSync("ARCHITECTURE.md", "utf8");
const version = (name: string) => (pkg.dependencies[name] ?? pkg.devDependencies[name] ?? "").replace(/^[\^~]/, "");
const row = (label: string) => doc.split("\n").find((l) => l.startsWith(`| ${label} |`)) ?? "";

describe("ARCHITECTURE.md suit les versions du dépôt", () => {
  it.each([
    ["Framework", ["next"]],
    ["UI", ["react"]],
    ["Langage", ["typescript"]],
    ["Styles", ["tailwindcss"]],
    ["ORM / migrations", ["drizzle-orm", "drizzle-kit"]],
    ["Décimaux", ["decimal.js"]],
    ["Validation", ["zod"]],
    ["Mots de passe", ["@node-rs/argon2"]],
    ["Tests", ["vitest", "playwright"]],
    ["Qualité", ["eslint", "knip", "prettier"]],
  ])("%s", (label, names) => {
    const line = row(label);
    expect(line, `ligne « ${label} » absente`).not.toBe("");
    for (const n of names) {
      const v = version(n);
      expect(v, `${n} absent de package.json`).not.toBe("");
      expect(line, `${n} ${v}`).toContain(v);
    }
  });
  it("Node.js annoncé = .nvmrc", () => {
    const node = readFileSync(".nvmrc", "utf8").trim();
    expect(row("Exécution")).toContain(node);
  });
});
