import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Schéma de la base en un fichier par domaine (audit de propreté du 20/12/2026, PR-02, v0.645). Les fichiers
 * s'importent dans un seul sens, ce qui évite tout cycle d'imports et dit où ranger une nouvelle table.
 */
const ORDER = ["colonnes", "commun", "socle", "achats", "rh", "finance", "haccp", "clients", "outils", "abonnement"];
const DIR = "src/lib/db/schema";

describe("schéma de la base par domaine", () => {
  it("plus de fichier unique schema.ts ; seuls les fichiers prévus existent", () => {
    expect(existsSync("src/lib/db/schema.ts")).toBe(false);
    const files = readdirSync(DIR).map((f) => f.replace(/\.ts$/, ""));
    expect(files.sort()).toEqual([...ORDER, "index"].sort());
  });

  it.each(ORDER)("%s.ts n'importe que des fichiers placés avant lui", (f) => {
    const src = readFileSync(`${DIR}/${f}.ts`, "utf8");
    for (const m of src.matchAll(/from "\.\/([a-z]+)"/g)) {
      expect(ORDER.indexOf(m[1]!), `${f} → ${m[1]}`).toBeLessThan(ORDER.indexOf(f));
    }
  });

  it("index.ts réexporte chaque domaine, pas les fabriques de colonnes", () => {
    const idx = readFileSync(`${DIR}/index.ts`, "utf8");
    for (const f of ORDER.slice(1)) expect(idx).toContain(`export * from "./${f}";`);
    expect(idx).not.toContain("./colonnes");
  });

  it("chaque table a un commentaire de rôle (repris par le dictionnaire des données)", () => {
    const missing: string[] = [];
    for (const f of ORDER) {
      const src = readFileSync(`${DIR}/${f}.ts`, "utf8");
      for (const m of src.matchAll(/(\*\/\s*)?\nexport const (\w+) = pgTable\(/g))
        if (!m[1]) missing.push(`${f}:${m[2]}`);
    }
    expect(missing.length, missing.join(", ")).toBeLessThanOrEqual(LEGACY_WITHOUT_COMMENT);
  });
});
/** Tables sans commentaire au découpage (aucune nouvelle ne doit s'ajouter). */
const LEGACY_WITHOUT_COMMENT = 34;
