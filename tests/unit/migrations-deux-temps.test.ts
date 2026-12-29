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
 *
 * Depuis la 0329 (C12-351), la marque est aussi exigée pour ce que l'ancienne version ne supporte pas à l'écriture : index unique
 * retiré (ses « ON CONFLICT » échouent), colonne rendue obligatoire, colonne obligatoire ajoutée sans valeur par défaut, règle d'accès ajoutée. Et un
 * index sur une grande table se crée sans arrêter les écritures (`-- hors-transaction:`, scripts/migrations-sures.ts).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HORS_TRANSACTION } from "../../scripts/migrations-sures";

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

const DEPUIS_ECRITURES = 329;
/** Tables les plus lourdes à 1 000 restaurants : un index y prend jusqu'à 30 secondes. */
const GRANDES =
  "audit_log|clock_events|clock_event_photos|clock_event_signatures|purchase_order_lines|purchase_invoice_lines|shifts|temperature_readings|sales_entries|trace_labels|trace_label_photos";
const sansCommentaires = (sql: string) => sql.replace(/^--(?!>).*$/gm, "");

/** Ce qui ne va pas dans une migration écrite après la 0329. */
function dangers(sql: string): string[] {
  const s = sansCommentaires(sql);
  const out: string[] = [];
  const creees = new Set([...s.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"(\w+)"/gi)].map((m) => m[1]));
  if (!MARQUE.test(sql)) {
    if (/\bDROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?"?\w+_(?:uq|unique)\b/i.test(s))
      out.push("index unique retiré");
    // La 0325 fermait des sessions que l'ancienne version lisait : le retour d'assistance échouait jusqu'au changement de version.
    const direct = s.replace(/CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\$(\w*)\$[\s\S]*?\$\1\$/gi, "");
    if (/\bCREATE\s+POLICY\b|\bENABLE\s+ROW\s+LEVEL\b|\bREVOKE\b/i.test(direct))
      out.push("droits retirés sur une table");
    if (/\bSET\s+NOT\s+NULL\b/i.test(s)) out.push("colonne rendue obligatoire");
    for (const i of s.split(/;|--> statement-breakpoint/)) {
      const table = /ALTER TABLE (?:"public"\.)?"(\w+)" ADD COLUMN/i.exec(i)?.[1];
      if (table && !creees.has(table) && /\bNOT\s+NULL\b/i.test(i) && !/\bDEFAULT\b/i.test(i))
        out.push("colonne obligatoire sans valeur par défaut");
    }
  }
  const index = [...s.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+([^;]*?)\s+ON\s+(?:"public"\.)?"?(\w+)"?/gi)];
  if (HORS_TRANSACTION.test(sql)) {
    if (
      index.some((m) => !/CONCURRENTLY\s+IF\s+NOT\s+EXISTS/i.test(m[1]!)) ||
      /\bDROP\s+INDEX\s+(?!CONCURRENTLY\s+IF\s+EXISTS)/i.test(s)
    )
      out.push("hors transaction : CONCURRENTLY et IF [NOT] EXISTS obligatoires, pour pouvoir recommencer");
  } else if (index.some((m) => new RegExp(`^(${GRANDES})$`).test(m[2]!) && !creees.has(m[2]!)))
    out.push("index sur une grande table : écritures arrêtées pendant sa création");
  return out;
}

describe("migrations pendant que le site tourne (C12-351)", () => {
  it("aucune migration depuis la 0329 ne casse les écritures de l'ancienne version ni ne les arrête", () => {
    const fautes = readdirSync(DIR)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) >= DEPUIS_ECRITURES)
      .flatMap((f) => dangers(readFileSync(path.join(DIR, f), "utf8")).map((d) => `${f} : ${d}`));
    expect(fautes).toEqual([]);
  });

  it("la règle repère les vrais cas passés et laisse passer les autres", () => {
    const lu = (debut: string) => {
      const f = readdirSync(DIR).find((n) => n.startsWith(debut) && n.endsWith(".sql"))!;
      return dangers(readFileSync(path.join(DIR, f), "utf8"));
    };
    expect(lu("0311")).toEqual(["index unique retiré"]);
    expect(lu("0328")).toEqual(["index sur une grande table : écritures arrêtées pendant sa création"]);
    expect(lu("0325")).toEqual(["droits retirés sur une table"]);
    expect(lu("0329")).toEqual([]);
    expect(lu("0320")).toEqual([]);
    expect(lu("0327")).toEqual([]);
    expect(dangers('ALTER TABLE "a" ALTER COLUMN "b" SET NOT NULL;')).toEqual(["colonne rendue obligatoire"]);
    expect(dangers('ALTER TABLE "a" ADD COLUMN "b" text NOT NULL;')).toEqual([
      "colonne obligatoire sans valeur par défaut",
    ]);
    expect(dangers('ALTER TABLE "a" ADD COLUMN "b" text DEFAULT \'x\' NOT NULL;')).toEqual([]);
    expect(
      dangers('-- deux-temps: plus écrit depuis la v0.3300\nALTER TABLE "a" ALTER COLUMN "b" SET NOT NULL;'),
    ).toEqual([]);
    const hors = "-- hors-transaction: grande table, écritures jamais arrêtées\n";
    expect(dangers(`${hors}CREATE INDEX CONCURRENTLY IF NOT EXISTS "i" ON "audit_log" ("id");`)).toEqual([]);
    expect(dangers(`${hors}CREATE INDEX CONCURRENTLY "i" ON "audit_log" ("id");`)).toHaveLength(1);
  });
});
