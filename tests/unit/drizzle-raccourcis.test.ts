import { readFileSync } from "node:fs";
import {
  and,
  asc,
  Column,
  count,
  desc,
  eq,
  exists,
  getTableName,
  getViewName,
  gte,
  inArray,
  is,
  Name,
  notInArray,
  Param,
  Placeholder,
  SQL,
  sql,
  StringChunk,
  Subquery,
  Table,
  View,
} from "drizzle-orm";
import { entityKind } from "drizzle-orm/entity";
import { drizzle } from "drizzle-orm/node-postgres";
import {
  alias,
  getTableConfig,
  PgColumn,
  PgDialect,
  PgTable,
  PgTimestamp,
  pgView,
  QueryBuilder,
  text,
} from "drizzle-orm/pg-core";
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

type Config = Parameters<SQL["toQuery"]>[0];
/** Texte et valeurs d'une requête, morceau par morceau comme Drizzle l'écrit sans raccourci : la référence. */
function texteDeReference(
  chunks: unknown[],
  c: Config,
  enClair: boolean,
  params: unknown[],
  typings: string[],
): string {
  const param = (v: unknown, typage = "none") => {
    params.push(v);
    typings.push(typage);
    return c.escapeParam(params.length - 1, v);
  };
  const clair = (v: unknown) =>
    (sql.empty() as unknown as { mapInlineParam(v: unknown, c: Config): string }).mapInlineParam(v, c);
  const suite = (l: unknown[], ec = enClair) => texteDeReference(l, c, ec, params, typings);
  const estSql = (x: unknown): x is { getSQL(): SQL; shouldOmitSQLParens?(): boolean } =>
    typeof (x as { getSQL?: unknown } | null)?.getSQL === "function";
  return chunks
    .map((x): string => {
      if (is(x, StringChunk)) return x.value.join("");
      if (is(x, Name)) return c.escapeName(x.value);
      if (x === undefined) return "";
      if (Array.isArray(x)) return `(${x.map((v, i) => (i ? ", " : "") + suite([v])).join("")})`;
      if (is(x, SQL))
        return suite(x.queryChunks, enClair || (x as unknown as { shouldInlineParams: boolean }).shouldInlineParams);
      if (is(x, Table)) return c.escapeName(getTableName(x));
      if (is(x, Column)) return `${c.escapeName(getTableName(x.table))}.${c.escapeName(x.name)}`;
      if (is(x, View)) return c.escapeName(getViewName(x));
      if (is(x, Param)) {
        if (is(x.value, Placeholder)) return param(x);
        const v = x.value === null ? null : x.encoder.mapToDriverValue(x.value);
        if (is(v, SQL)) return suite([v]);
        return enClair ? clair(v) : param(v, c.prepareTyping?.(x.encoder));
      }
      if (is(x, Placeholder)) return param(x);
      if (is(x, SQL.Aliased) && x.fieldAlias !== undefined) return c.escapeName(x.fieldAlias);
      if (is(x, Subquery))
        return x._.isWith ? c.escapeName(x._.alias) : `(${suite([x._.sql])}) ${c.escapeName(x._.alias)}`;
      if (estSql(x)) return x.shouldOmitSQLParens?.() ? suite([x.getSQL()]) : `(${suite([x.getSQL()])})`;
      return enClair ? clair(x) : param(x);
    })
    .join("");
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

  it("chaque forme de requête donne le texte, les valeurs et les types de Drizzle sans raccourci", () => {
    const dialecte = new PgDialect();
    const tables = Object.values(schema).filter((t) => reference(t, PgTable)) as PgTable[];
    const e = alias(establishments, "e");
    const sous = qb
      .select({ id: salesEntries.id, nom: sql`${1} + 1`.as("nom") })
      .from(salesEntries)
      .where(eq(salesEntries.id, "s"))
      .as("sous");
    const avec = qb.$with("avec").as(qb.select().from(establishments).where(eq(establishments.name, "a")));
    const vue = pgView("vue", { id: text("id") }).as(sql`select 1`);
    const requetes: SQL[] = [
      ...tables.map((t) =>
        qb
          .select()
          .from(t)
          .where(eq(getTableConfig(t).columns[0]!, sql.param("x")))
          .getSQL(),
      ),
      qb.select().from(sous).leftJoin(e, eq(e.id, sous.id)).where(gte(sous.nom, "b")).getSQL(),
      qb
        .with(avec)
        .select()
        .from(avec)
        .where(
          exists(
            qb
              .select()
              .from(e)
              .where(notInArray(e.id, ["a", "b"])),
          ),
        )
        .getSQL(),
      qb
        .select({ id: e.id })
        .from(e)
        .union(qb.select({ id: salesEntries.id }).from(salesEntries))
        .limit(3)
        .getSQL(),
      sql`select ${vue}, ${vue.id}, ${[1, [2, null], sql`x`]}, ${sql.placeholder("p")}, ${sql.param(sql.placeholder("q"))}, ${undefined}, ${[]}`,
      sql`select ${"l'eau"}, ${3}, ${true}, ${null}, ${{ a: 1 }}, ${sql.param(new Date(0), salesEntries.createdAt)}`.inlineParams(),
      sql`select ${sql`${1}, ${sql`${"deux"}`.inlineParams()}, ${3}`}, ${sql.identifier('gui"llemet')}, ${sql.raw("brut")}`,
      sql`${eq(salesEntries.createdAt, new Date(0))} or ${sql.join([sql`${1}`, sql`${2}`], sql`, `)} or ${{ b: 2 }}`,
      sql.empty(),
    ];
    expect(requetes.length).toBeGreaterThan(300);
    for (const q of requetes) {
      const params: unknown[] = [];
      const typings: string[] = [];
      let config: Config | undefined;
      const espion = Object.create(q) as SQL;
      espion.toQuery = (c) => ((config = c), { sql: "", params: [] });
      dialecte.sqlToQuery(espion);
      const texte = texteDeReference([q], config!, false, params, typings);
      const vrai = dialecte.sqlToQuery(q);
      expect(vrai.sql).toBe(texte);
      expect(vrai.params).toEqual(params);
      expect(vrai.typings ?? []).toEqual(typings);
    }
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
