import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/pool";
import { contient } from "@/lib/db/contient";

describe("recherche en base : lettres d'Europe de l'Est, turques et allemandes", () => {
  it.each([
    ["Łukasz Małek", "lukasz malek"],
    ["Łukasz Małek", "Łukasz Małek"],
    ["Yiğit Işık", "yigit isik"],
    ["Đorđe Weiß", "dorde weiss"],
    ["Crème brûlée", "creme"],
  ])("%s est trouvé avec « %s »", async (nom, tape) => {
    const r = await db.execute(sql`SELECT ${contient(sql`${nom}::text`, `%${tape}%`)} AS ok`);
    expect(r.rows[0]).toEqual({ ok: true });
  });
});
