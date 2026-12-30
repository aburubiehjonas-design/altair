import { sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { db, dbACote, pool } from "@/lib/db/pool";
import { ifSomeoneTold } from "@/lib/services/core/notification-commun";

afterAll(async () => {
  await pool.end();
});

/** Troisième garde-fou de tests/setup-sql.ts (C10-184) : `ifSomeoneTold` ouvre la transaction, comme un vrai service. */
it("un service ne prend pas une deuxième connexion pendant sa transaction ; la réserve à part et la suite restent permises", async () => {
  await expect(
    ifSomeoneTold(db, async () => {
      await db.execute(sql`select 1`);
      return true;
    }),
  ).rejects.toMatchObject({ cause: { message: expect.stringContaining("Deuxième connexion") } });
  let plusTard: Promise<unknown> | undefined;
  const fait = await ifSomeoneTold(db, async (tx) => {
    await tx.execute(sql`select 1`);
    await dbACote.execute(sql`select 1`);
    plusTard = new Promise((ok, ko) => setTimeout(() => db.execute(sql`select 1`).then(ok, ko), 0));
    await new Promise((r) => setTimeout(r, 20));
    return true;
  });
  expect(fait).toBe(true);
  await plusTard;
  await db.execute(sql`select 1`);
});
