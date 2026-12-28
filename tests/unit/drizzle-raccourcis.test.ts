import { readFileSync } from "node:fs";
import {
  and,
  asc,
  Column,
  count,
  desc,
  eq,
  gte,
  inArray,
  is,
  Param,
  Placeholder,
  SQL,
  sql,
  Subquery,
  Table,
  View,
} from "drizzle-orm";
import { entityKind } from "drizzle-orm/entity";
import { drizzle } from "drizzle-orm/node-postgres";
import { alias, getTableConfig, PgColumn, PgDialect, PgTable, PgTimestamp, QueryBuilder } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";

/** `is()` tel que Drizzle l'écrit, sans raccourci : la référence. */
function reference(value: unknown, type: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const kind = (type as Record<symbol, unknown>)[entityKind];
  for (let c = Object.getPrototypeOf(value)?.constructor; c; c = Object.getPrototypeOf(c))
    if (entityKind in c && c[entityKind] === kind) return true;
  return false;
}

const { salesEntries, establishments } = schema;
const qb = new QueryBuilder();

/** Base factice : rend toujours les mêmes lignes, dans l'ordre des colonnes demandées. */
const baseAvec = (rows: unknown[][]) => drizzle({ query: async () => ({ rows }) } as unknown as Pool, { schema });

describe("Raccourcis de drizzle-orm (patches/)", () => {
  it("le correctif vise la version installée", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(Object.keys(pkg.pnpm.patchedDependencies)).toContain(`drizzle-orm@${pkg.dependencies["drizzle-orm"]}`);
    expect(readFileSync("node_modules/drizzle-orm/entity.js", "utf8")).toContain("ALTAIR");
    // L'image de production installe les dépendances avec le correctif.
    expect(readFileSync("Dockerfile", "utf8")).toMatch(/COPY patches \.\/patches[\s\S]*pnpm install --frozen-lockfile/);
  });

  it("chaque table, colonne et morceau de requête garde sa nature", () => {
    const tables = Object.values(schema).filter((t) => reference(t, PgTable)) as PgTable[];
    expect(tables.length).toBeGreaterThan(100);
    const autre = alias(establishments, "autre");
    const sous = qb.select({ id: salesEntries.id }).from(salesEntries).as("sous");
    const valeurs: unknown[] = [
      ...tables,
      ...tables.flatMap((t) => getTableConfig(t).columns),
      autre,
      autre.id,
      sous,
      sous.id,
      sql`1`,
      sql`1`.as("un"),
      sql.param(1),
      sql.placeholder("p"),
      sql.identifier("n"),
      [],
      {},
      new Date(),
      null,
      undefined,
      "texte",
    ];
    const types = [Table, PgTable, Column, PgColumn, PgTimestamp, SQL, SQL.Aliased, Param, Placeholder, Subquery, View];
    // Deux passages : le second lit les réponses gardées.
    for (let k = 0; k < 2; k++)
      for (const v of valeurs)
        for (const t of types) if (is(v, t as never) !== reference(v, t)) throw new Error(`${k} ${t.name}`);
    expect(() => is({}, class Inconnue {} as never)).toThrow(/Drizzle entity/);
  });

  it("le texte et les valeurs d'une requête ne changent pas", () => {
    const e = alias(establishments, "e");
    const q = qb
      .select({ id: salesEntries.id, nom: e.name, nb: count(), libre: sql<string>`max(${e.name})`.as("libre") })
      .from(salesEntries)
      .leftJoin(e, eq(e.id, salesEntries.establishmentId))
      .where(and(inArray(salesEntries.id, ["a", "b"]), gte(e.name, "c")))
      .groupBy(salesEntries.id, e.name)
      .orderBy(desc(e.name), asc(salesEntries.id))
      .limit(5)
      .toSQL();
    expect(q.sql).toBe(
      'select "sales_entries"."id", "e"."name", count(*), max("e"."name") as "libre" from "sales_entries" ' +
        'left join "establishments" "e" on "e"."id" = "sales_entries"."establishment_id" ' +
        'where ("sales_entries"."id" in ($1, $2) and "e"."name" >= $3) ' +
        'group by "sales_entries"."id", "e"."name" order by "e"."name" desc, "sales_entries"."id" asc limit $4',
    );
    expect(q.params).toEqual(["a", "b", "c", 5]);
    expect(new PgDialect().sqlToQuery(sql`select ${[1, 2]}, ${null}`).sql).toBe("select ($1, $2), $3");
    expect(qb.select({ id: e.id, nom: e.name }).from(e).toSQL().sql).toBe(
      'select "id", "name" from "establishments" "e"',
    );
  });

  it("les lignes sont rangées pareil : jointure vide, date, objet imbriqué", async () => {
    const e = alias(establishments, "e");
    const db = baseAvec([
      ["v1", "2026-12-28 10:00:00+00", "e1", "Chez Essai"],
      ["v2", null, null, null],
    ]);
    const lignes = await db
      .select({
        id: salesEntries.id,
        dates: { cree: salesEntries.createdAt },
        lieu: { id: e.id, nom: e.name },
      })
      .from(salesEntries)
      .leftJoin(e, eq(e.id, salesEntries.establishmentId));
    expect(lignes).toEqual([
      { id: "v1", dates: { cree: new Date("2026-12-28T10:00:00Z") }, lieu: { id: "e1", nom: "Chez Essai" } },
      { id: "v2", dates: { cree: null }, lieu: null },
    ]);
  });
});
