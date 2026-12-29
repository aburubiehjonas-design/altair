import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { markReleaseSeen, seenRelease } from "@/lib/services/account/account";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Nouveautes");
  B = await makeTenant("Autre");
});
afterAll(async () => {
  await pool.end();
});

describe("nouveautés vues, mémorisées par compte", () => {
  it("une écriture et un journal par version ; propre à chaque compte", async () => {
    expect(await seenRelease(A.ctx.userId)).toBeNull();
    expect(await markReleaseSeen(A.ctx, "0.69.0")).toBe(true);
    expect(await markReleaseSeen(A.ctx, "0.69.0")).toBe(false);
    expect(await seenRelease(A.ctx.userId)).toBe("0.69.0");
    expect(await seenRelease(B.ctx.userId)).toBeNull();
    expect(await markReleaseSeen(A.ctx, "pas une version")).toBe(false);
    expect(await markReleaseSeen(A.ctx, "0.70.0")).toBe(true);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "user.release_seen")))
      .orderBy(schema.auditLog.createdAt);
    expect(audit.map((a) => (a.after as { version: string }).version)).toEqual(["0.69.0", "0.70.0"]);
  });
});
