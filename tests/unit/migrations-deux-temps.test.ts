/**
 * Migrations en deux temps (audit d'architecture ARC-21, v0.619).
 *
 * Le déploiement applique les migrations AVANT de basculer sur la nouvelle image (deploy/deploy.sh), et un échec du
 * contrôle d'affichage garde l'ancienne image en ligne : l'ancienne version doit donc toujours fonctionner sur le
 * nouveau schéma. Une migration ne retire ni ne renomme ce que la version en ligne utilise encore :
 *
 * 1. version N : ajouter la nouvelle colonne ou table, le code écrit dans les deux et lit la nouvelle ;
 * 2. version N+1 (ou plus tard) : retirer l'ancienne, quand plus aucune version en ligne ne la lit.
 *
 * Toute instruction destructrice (DROP TABLE, DROP COLUMN, RENAME, changement de type) dans une migration postérieure
 * à 0264 doit porter une ligne `-- deux-temps: <raison>` qui dit pourquoi la version précédente n'en dépend plus.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "drizzle";
/** Dernière migration écrite avant la règle : les plus anciennes sont déjà en production. */
const DEPUIS = 264;
const DESTRUCTIF =
  /\bDROP\s+TABLE\b|\bDROP\s+COLUMN\b|\bRENAME\s+(COLUMN\b|TO\b)|\bALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i;
const MARQUE = /^--\s*deux-temps:\s*\S.{9,}/m;

function migrationsSansMarque(files: { name: string; sql: string }[], depuis = DEPUIS): string[] {
  return files
    .filter((f) => Number(f.name.slice(0, 4)) > depuis)
    .filter((f) => DESTRUCTIF.test(f.sql.replace(/^--.*$/gm, "")) && !MARQUE.test(f.sql))
    .map((f) => f.name);
}

describe("migrations en deux temps", () => {
  it("aucune migration récente ne retire ou ne renomme sans la marque « deux-temps »", () => {
    const files = readdirSync(DIR)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .map((name) => ({ name, sql: readFileSync(path.join(DIR, name), "utf8") }));
    expect(files.some((f) => f.name.startsWith(String(DEPUIS).padStart(4, "0")))).toBe(true);
    expect(migrationsSansMarque(files)).toEqual([]);
  });

  it("la règle repère bien les instructions destructrices", () => {
    const m = (sql: string) => migrationsSansMarque([{ name: "0999_x.sql", sql }]);
    expect(m('ALTER TABLE "a" DROP COLUMN "b";')).toEqual(["0999_x.sql"]);
    expect(m('DROP TABLE "a";')).toEqual(["0999_x.sql"]);
    expect(m('ALTER TABLE "a" RENAME COLUMN "b" TO "c";')).toEqual(["0999_x.sql"]);
    expect(m('ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE numeric(19, 4);')).toEqual(["0999_x.sql"]);
    expect(m('ALTER TABLE "a" ADD COLUMN "b" text;')).toEqual([]);
    expect(m('DROP INDEX "a_idx";')).toEqual([]);
    expect(m("-- DROP TABLE dans un commentaire seulement\nSELECT 1;")).toEqual([]);
    expect(m('-- deux-temps: la v0.700 ne lit plus "b" depuis la v0.699\nALTER TABLE "a" DROP COLUMN "b";')).toEqual(
      [],
    );
    expect(m('-- deux-temps: ok\nALTER TABLE "a" DROP COLUMN "b";')).toEqual(["0999_x.sql"]);
    expect(migrationsSansMarque([{ name: "0200_x.sql", sql: 'DROP TABLE "a";' }])).toEqual([]);
  });
});
