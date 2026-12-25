import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { clearNotifications, listNotifications, markNotificationsRead } from "@/lib/services/core/feedback";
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

  it("une alerte arrivée après l'affichage de la page n'est ni supprimée, ni marquée lue, ni retenue (C16-152)", async () => {
    const N = schema.notifications,
      D = schema.notificationDeliveries;
    const add = async (title: string, createdAt: Date) => {
      const base = { organizationId: A.org.id, userId: A.userId, title, createdAt };
      const [n] = await db
        .insert(N)
        .values({ ...base, kind: "temperature_hors_plage" })
        .returning();
      await db.insert(D).values({
        ...base,
        category: "hygiene",
        channel: "push",
        status: "en_attente",
        notificationId: n!.id,
        payload: { body: "", href: null },
      });
    };
    const shown = new Date();
    await add("Vue", new Date(shown.getTime() - 1000));
    await add("Pas encore vue", new Date(shown.getTime() + 1000));
    const unread = async () => (await listNotifications(A.ctx)).items.filter((n) => !n.readAt).map((n) => n.title);
    await markNotificationsRead(A.ctx, undefined, undefined, shown);
    expect(await unread()).toEqual(["Pas encore vue"]);
    expect(await clearNotifications(A.ctx, shown)).toBe(1);
    expect(await unread()).toEqual(["Pas encore vue"]);
    const waiting = await db.select().from(D).where(eq(D.status, "en_attente"));
    expect(waiting.map((d) => d.title)).toEqual(["Pas encore vue"]);
  });
});
