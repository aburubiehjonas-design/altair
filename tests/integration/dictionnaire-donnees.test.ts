import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { buildDictionary, DICTIONARY_DIR, readSchemaSource } from "../../scripts/dictionnaire-donnees";
import { tableRoles } from "@/lib/platform/table-roles";
import { resetTestDatabase } from "./helpers";

/**
 * Dictionnaire des données (audit d'architecture ARC-05, v0.622) : docs/donnees/ doit décrire la base telle que les
 * migrations la construisent. Après une migration : `pnpm db:dictionnaire` (base locale migrée), puis committer docs/donnees/.
 */
beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("dictionnaire des données", () => {
  it("docs/donnees/ est à jour avec les migrations et schema.ts", async () => {
    const files = await buildDictionary(
      async <T>(text: string) => (await pool.query(text)).rows as T[],
      readSchemaSource(),
    );
    const stale: string[] = [];
    for (const [name, content] of files) {
      let current = "";
      try {
        current = readFileSync(path.join(DICTIONARY_DIR, name), "utf8");
      } catch {
        /* fichier absent */
      }
      if (current !== content) stale.push(name);
    }
    expect(stale, "lancer `pnpm db:dictionnaire` puis committer docs/donnees/").toEqual([]);
  });

  it("le rôle d'une table est la première phrase de son commentaire dans schema.ts", () => {
    const roles = tableRoles(
      `/**\n * Tables d'essai. Deuxième phrase ignorée.\n */\nexport const essais = pgTable(\n  "essais", {});\n` +
        `export const sansRole = pgTable("sans_role", {});`,
    );
    expect(roles.get("essais")).toBe("Tables d'essai.");
    expect(roles.has("sans_role")).toBe(false);
  });
});
