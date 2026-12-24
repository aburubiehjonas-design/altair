import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { allFor, mapLimit } from "@/lib/db/concurrency";

/** Garde-fou de tests/setup-sql.ts (C12-031) : une transaction n'a qu'une connexion, une requête à la fois. */
const un = (dbx: Pick<typeof db, "execute">, n: number) => dbx.execute(sql`SELECT ${n}::int AS n`);

afterAll(async () => {
  await pool.end();
});

describe("une requête à la fois dans une transaction", () => {
  it("Promise.all y est refusé ; allFor et mapLimit passent, dans l'ordre", async () => {
    await expect(db.transaction((tx) => Promise.all([un(tx, 1), un(tx, 2)]))).rejects.toThrow();
    const [a, b, c] = await db.transaction((tx) => allFor(tx, [() => un(tx, 1), () => un(tx, 2), () => null]));
    expect([a.rows, b.rows, c]).toEqual([[{ n: 1 }], [{ n: 2 }], null]);
    const l = await db.transaction((tx) => mapLimit(tx, [3, 4, 5], 5, async (n) => (await un(tx, n)).rows[0]));
    expect(l).toEqual([{ n: 3 }, { n: 4 }, { n: 5 }]);
  });

  it("sur le pool, les lectures partent ensemble sur des connexions distinctes", async () => {
    const [a, b] = await allFor(db, [() => un(db, 1), () => un(db, 2)]);
    expect([a.rows, b.rows]).toEqual([[{ n: 1 }], [{ n: 2 }]]);
  });
});
