import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { schema } from "@/lib/db/pool";
import { comptesActifs, organisationOuverte } from "@/lib/services/core/access";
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

  it("repère la table du dehors relue sans être renommée (C13-196)", () => {
    const O = schema.organizations;
    const lire = (ou: ReturnType<typeof sql>) => db.select({ id: O.id }).from(O).where(ou).toSQL().sql;
    expect(
      comparaisonMuette(lire(sql`exists (select 1 from ${O} where ${O.id} = ${O.id} and ${O.suspendedAt} is null)`)),
    ).toBe('"organizations"."id" = "organizations"."id"');
    expect(comparaisonMuette("select 1 from shifts s where s.employee_id = s.employee_id")).toBe(
      "s.employee_id = s.employee_id",
    );
    expect(comparaisonMuette(lire(organisationOuverte(O.id)))).toBeNull();
    expect(comparaisonMuette(lire(comptesActifs(O.id)))).toBeNull();
  });

  it("ne gêne pas les écritures normales", () => {
    for (const q of [
      'select "a"."org_id" from "a" inner join "b" on "a"."org_id" = "b"."org_id"',
      'select * from "a" join "b" on "a"."b_id" = "b"."id"',
      'select * from "a" where "a"."day" = "a"."day_end" and "a"."id" = $1',
      "select 1 from shifts s join shifts s2 on s2.employee_id = s.employee_id and s2.date = s2.date - 1",
      'update "t" set "nom" = "autre" where "t"."id" = $1',
      'insert into "t" ("id") values ($1) on conflict do update set "id" = excluded."id"',
    ])
      expect(comparaisonMuette(q)).toBeNull();
  });
});
