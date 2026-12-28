import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { ordreNom } from "@/lib/db/contient";
import { rangerParNom } from "@/lib/format/ordre";

afterAll(async () => {
  await pool.end();
});

describe("ordre alphabétique lu dans la base (C11-164)", () => {
  it("accents et majuscules ignorés, nombres comptés, comme `rangerParNom`", async () => {
    const attendu = ["abricot", "Écrevisse", "Épicerie", "Frigo 2", "frigo 10", "Metro", "Œuf", "zeste", "Zoé"];
    const melange = ["Zoé", "Œuf", "frigo 10", "abricot", "Metro", "Épicerie", "zeste", "Frigo 2", "Écrevisse"];
    const r = await db.execute<{ n: string }>(
      sql`select v.n from unnest(array[${sql.join(
        melange.map((x) => sql`${x}::text`),
        sql`, `,
      )}]) as v(n) order by ${ordreNom(sql`v.n`)}`,
    );
    expect(r.rows.map((x) => x.n)).toEqual(attendu);
    expect(rangerParNom(melange, (x) => x)).toEqual(attendu);
  });
});
