import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { schema } from "@/lib/db/pool";
import { comparaisonMuette } from "../setup-sql";

const db = drizzle.mock({ schema });
const E = schema.equipment,
  R = schema.temperatureReadings;

describe("sous-requête comparée à elle-même (C12-016)", () => {
  it("repère la colonne sans nom de table, accepte le nom complet", () => {
    const compte = (id: ReturnType<typeof sql>) => db.select({ n: id }).from(E).toSQL().sql;
    expect(comparaisonMuette(compte(sql`(select count(*) from ${R} r where r.equipment_id = ${E.id})`))).toBe(
      'r.equipment_id = "id"',
    );
    expect(comparaisonMuette(compte(sql`(select 1 from ${R} where ${R.establishmentId} = ${E.establishmentId})`))).toBe(
      '"establishment_id" = "establishment_id"',
    );
    expect(
      comparaisonMuette(compte(sql`(select count(*) from ${R} r where r.equipment_id = ${sql`${E.id}`})`)),
    ).toBeNull();
  });

  it("ne gêne pas les écritures normales", () => {
    for (const q of [
      'select "a"."org_id" from "a" inner join "b" on "a"."org_id" = "b"."org_id"',
      'select * from "a" join "b" on "a"."b_id" = "b"."id"',
      'update "t" set "nom" = "autre" where "t"."id" = $1',
      'insert into "t" ("id") values ($1) on conflict do update set "id" = excluded."id"',
    ])
      expect(comparaisonMuette(q)).toBeNull();
  });
});
