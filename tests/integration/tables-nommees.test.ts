import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { tableLabel } from "@/lib/services/account/establishment-deletion";

/**
 * Audit 360°, chantier 07, C07-062 : l'archive complète rangeait plus de la moitié des tables dans « Autres données », sous leur
 * nom technique anglais (recipes.csv, suppliers.csv…). Une table ajoutée plus tard doit être nommée dans `GROUPS`.
 */
afterAll(() => pool.end());

describe("chaque table du compte a un nom en français", () => {
  it("aucune table sans thème ni libellé, aucun fichier en double dans l'archive", async () => {
    const { rows } = await db.execute<{ t: string }>(sql`
      SELECT DISTINCT c.table_name AS t FROM information_schema.columns c
      JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name
      WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.column_name = 'organization_id'`);
    expect(rows.length).toBeGreaterThan(200);
    expect(rows.map((r) => r.t).filter((t) => !tableLabel(t))).toEqual([]);
    const paths = rows.map((r) => tableLabel(r.t)!).map((l) => `${l.group}/${l.label}`.toLowerCase());
    expect(paths.filter((p, i) => paths.indexOf(p) !== i)).toEqual([]);
    // Un « / » couperait le nom du fichier en deux dossiers.
    expect(paths.filter((p) => p.split("/").length !== 2)).toEqual([]);
  });
});
