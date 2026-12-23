import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { clearNotifications, listNotifications } from "@/lib/services/core/feedback";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Soleil");
  B = await makeTenant("Autre");
});
afterAll(async () => {
  await pool.end();
});

describe("Notifications « Tout supprimer »", () => {
  it("efface toutes mes notifications, jamais celles des autres, et le trace", async () => {
    const row = (c: typeof A.ctx, title: string) => ({
      organizationId: c.organizationId,
      userId: c.userId,
      kind: "test",
      title,
    });
    await db.insert(schema.notifications).values([row(A.ctx, "Un"), row(A.ctx, "Deux"), row(B.ctx, "Autre")]);
    expect(await clearNotifications(A.ctx)).toBe(2);
    expect((await listNotifications(A.ctx)).items).toHaveLength(0);
    expect((await listNotifications(B.ctx)).items).toHaveLength(1);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "notification.clear_all")));
    expect(audit).toHaveLength(1);
    expect(await clearNotifications(A.ctx)).toBe(0);
  });
});
