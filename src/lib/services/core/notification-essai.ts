import { and, eq, gte, inArray, type SQL, isNull } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { TEST_TITLE, pushKeys, deliverOnePush } from "@/lib/services/core/notification-envois";
import { D, S } from "@/lib/services/core/notification-commun";

/**
 * Notification d'essai envoyée à soi-même sur tous ses canaux activés. Les appareils sont joints tout de suite : l'essai dit
 * lequel a accepté l'envoi, au lieu d'annoncer « arrive dans la minute » à un téléphone qui ne reçoit plus rien.
 */
export async function sendTestNotification(ctx: AccessContext, dbx: DB = defaultDb) {
  const since = new Date();
  const r = await dbx.transaction(async (tx) => {
    const out = await dispatchNotification(tx, ctx.organizationId, [ctx.userId], {
      category: "systeme",
      kind: "test",
      title: TEST_TITLE,
      body: "Si vous lisez ceci, ce canal fonctionne.",
      href: "/notifications/preferences",
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.test",
      entityType: "user",
      entityId: ctx.userId,
      after: out,
    });
    return out;
  });
  const test = and(
    eq(D.organizationId, ctx.organizationId),
    eq(D.userId, ctx.userId),
    eq(D.title, TEST_TITLE),
    gte(D.createdAt, since),
  );
  const [mail] = await dbx
    .select({ error: D.error })
    .from(D)
    .where(and(test, eq(D.channel, "email"), inArray(D.status, ["echec", "indisponible"])))
    .limit(1);
  const devices = r.push ? await withoutTenant(() => deliverTestPush(test, dbx)) : [];
  return { ...r, mailError: mail?.error ?? null, devices };
}

/** Envoi immédiat des push de l'essai ; réservés comme dans la file, pour ne pas sonner deux fois. */
async function deliverTestPush(test: SQL | undefined, dbx: DB) {
  const now = new Date();
  const rows = await dbx
    .update(D)
    .set({ nextAttemptAt: new Date(now.getTime() + 2 * 60_000) })
    .where(and(test, eq(D.channel, "push"), eq(D.status, "en_attente"), isNull(D.nextAttemptAt)))
    .returning();
  const keys = await pushKeys(dbx);
  return Promise.all(
    rows.map(async (d) => {
      const [s] = d.pushSubscriptionId ? await dbx.select().from(S).where(eq(S.id, d.pushSubscriptionId)) : [];
      const out = await deliverOnePush(dbx, d, s ?? null, null, keys, now);
      const [after] = out === "envoye" ? [] : await dbx.select({ error: D.error }).from(D).where(eq(D.id, d.id));
      return { label: s?.label ?? "Appareil", ok: out === "envoye", error: after?.error ?? null };
    }),
  );
}
