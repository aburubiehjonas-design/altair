import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  clearNotifications,
  deleteNotifications,
  listNotifications,
  markNotificationsRead,
} from "@/lib/services/core/feedback";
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

  it("des lignes supprimées en première page : « Suivant » ne saute aucune alerte (C16-359)", async () => {
    await clearNotifications(B.ctx);
    const t = Date.now();
    await db.insert(schema.notifications).values(
      Array.from({ length: 70 }, (_, i) => ({
        organizationId: B.org.id,
        userId: B.userId,
        kind: "test",
        title: `Alerte ${i + 1}`,
        createdAt: new Date(t - i * 1000),
      })),
    );
    const read = async (page: number, less = 0) => {
      const l = await listNotifications(B.ctx, { page, less });
      return { ...l, titles: l.items.map((n) => n.title) };
    };
    const one = await read(1);
    expect(one).toMatchObject({ pages: 3, less: 0 });
    await deleteNotifications(
      B.ctx,
      one.items.slice(0, 5).map((n) => n.id),
    );
    const two = await read(2, 5);
    expect(two.titles[0]).toBe("Alerte 31");
    expect(two.titles).toHaveLength(30);
    expect(two).toMatchObject({ page: 2, pages: 3, less: 5 });
    // Deux de plus en deuxième page : la dernière page garde la suite entière.
    await deleteNotifications(
      B.ctx,
      two.items.slice(0, 2).map((n) => n.id),
    );
    const three = await read(3, 7);
    expect(three.titles).toEqual(Array.from({ length: 10 }, (_, i) => `Alerte ${61 + i}`));
    // Adresse retouchée à la main : jamais une page vide ni une erreur.
    for (const less of [-3, Number.NaN, 5000, 2.7]) expect((await read(2, less)).titles.length).toBeGreaterThan(0);
    expect((await read(1, 5000)).titles[0]).toBe("Alerte 6");
  });
});
