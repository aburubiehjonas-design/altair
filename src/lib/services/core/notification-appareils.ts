import { createHash } from "node:crypto";
import { and, eq, ne, inArray, sql, gte, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { safeEndpoint } from "@/lib/notify/push";
import { nativeEndpoint, isNativeEndpoint } from "@/lib/notify/native-push";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { withoutTenant } from "@/lib/db/tenant";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { listUserOrganizations } from "@/lib/services/core/access";
import { S, NotificationError, UUID, D } from "@/lib/services/core/notification-commun";

/* ──────────────── Appareils (push) ──────────────── */

const b64url = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+=*$/);
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: b64url(80, 100), auth: b64url(16, 32) }),
  label: z.string().trim().max(60).optional(),
});

/**
 * Appareil passé à une autre personne (audit ChatGPT SEC-08) : l'isolation empêche de toucher les lignes des autres sociétés ;
 * ce traitement de plateforme, limité à CETTE adresse, retire celles des autres comptes (trace dans leur société). Les
 * lignes de la même personne dans ses autres sociétés restent : son téléphone reçoit les alertes de toutes (K-901).
 */
async function releaseFromOthers(ctx: AccessContext, endpoint: string, dbx: DB) {
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const gone = await tx
        .delete(S)
        .where(and(eq(S.endpoint, endpoint), ne(S.organizationId, ctx.organizationId), ne(S.userId, ctx.userId)))
        .returning({ id: S.id, organizationId: S.organizationId, userId: S.userId });
      for (const x of gone)
        await writeAudit(tx, {
          organizationId: x.organizationId,
          userId: x.userId,
          action: "notification.device_remove",
          entityType: "push_subscription",
          entityId: x.id,
          after: { reason: "appareil relié à un autre compte" },
        });
    }),
  );
}

/**
 * Même appareil dans les autres sociétés de la personne (K-901) : avant, seule la dernière société ouverte l'atteignait.
 * Seulement les sociétés dont elle est membre, relues en base ; une transaction par société, pour ne tenir qu'un journal.
 */
async function attachToMyCompanies(
  ctx: AccessContext,
  d: { endpoint: string; p256dh: string; auth: string; label: string },
  dbx: DB,
) {
  await withoutTenant(async () => {
    const orgs = (await listUserOrganizations(ctx.userId, dbx)).filter((o) => o.id !== ctx.organizationId);
    if (!orgs.length) return;
    const known = await dbx
      .select({ o: S.organizationId, p256dh: S.p256dh, auth: S.auth })
      .from(S)
      .where(and(eq(S.endpoint, d.endpoint), eq(S.userId, ctx.userId)));
    for (const o of orgs) {
      const k = known.find((x) => x.o === o.id);
      if (k && k.p256dh === d.p256dh && k.auth === d.auth) continue;
      await dbx.transaction(async (tx) => {
        const [row] = await tx
          .insert(S)
          .values({ organizationId: o.id, userId: ctx.userId, ...d })
          .onConflictDoUpdate({
            target: [S.organizationId, S.endpoint],
            set: { p256dh: d.p256dh, auth: d.auth, label: d.label },
            setWhere: eq(S.userId, ctx.userId),
          })
          .returning({ id: S.id });
        if (row && !k)
          await writeAudit(tx, {
            organizationId: o.id,
            userId: ctx.userId,
            action: "notification.device_add",
            entityType: "push_subscription",
            entityId: row.id,
            after: { label: d.label },
          });
      });
    }
  });
}

export async function savePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new NotificationError(m));
  const v = pushSubscriptionSchema.parse(input);
  if (!safeEndpoint(v.endpoint)) throw new NotificationError("Adresse de notification refusée.");
  const label = v.label || "Appareil";
  await releaseFromOthers(ctx, v.endpoint, dbx);
  const id = await dbx.transaction(async (tx) => {
    // Même navigateur : l'abonnement passe à la personne connectée (un appareil partagé ne prévient que la dernière).
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        endpoint: v.endpoint,
        p256dh: v.keys.p256dh,
        auth: v.keys.auth,
        label,
      })
      .onConflictDoUpdate({
        target: [S.organizationId, S.endpoint],
        set: {
          userId: ctx.userId,
          p256dh: v.keys.p256dh,
          auth: v.keys.auth,
          label,
          // Changé de main : relié par cette personne maintenant (C16-348, `moveWaitingPush`).
          createdAt: sql`CASE WHEN ${S.userId} <> excluded.user_id THEN now() ELSE ${S.createdAt} END`,
        },
      })
      .returning({ id: S.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.device_add",
      entityType: "push_subscription",
      entityId: row!.id,
      after: { label },
    });
    return row!.id;
  });
  await attachToMyCompanies(ctx, { endpoint: v.endpoint, ...v.keys, label }, dbx);
  return id;
}

/** Empreinte d'un appareil au journal : son adresse d'envoi est un secret, elle n'y est jamais écrite. */
const deviceMark = (endpoint: string) => createHash("sha256").update(endpoint).digest("base64url").slice(0, 32);
const PASSWORD_MOTIF = "mot_de_passe";

/**
 * Mot de passe changé (téléphone perdu, compte deviné) : les sessions des autres appareils se ferment, leurs notifications
 * aussi (C13-064). Avant, un téléphone volé affichait encore les alertes du restaurant. `keepId` : appareil d'où part le
 * changement, gardé. Un appareil légitime retrouve ses alertes dès que la personne s'y reconnecte (`keepPushDevice`).
 */
export async function forgetPushAfterPassword(userId: string, keepId: string | null, tx: DB): Promise<number> {
  return withoutTenant(async () => {
    const rows = await tx
      .select({ id: S.id, endpoint: S.endpoint, organizationId: S.organizationId, label: S.label })
      .from(S)
      .where(eq(S.userId, userId));
    // Un appareil a une ligne par société de la personne : toutes reconnues par la même adresse.
    const here = rows.find((r) => r.id === keepId)?.endpoint;
    const gone = rows.filter((r) => r.endpoint !== here);
    if (!gone.length) return 0;
    await tx.delete(S).where(
      and(
        eq(S.userId, userId),
        inArray(
          S.id,
          gone.map((r) => r.id),
        ),
      ),
    );
    for (const r of gone)
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId,
        action: "notification.device_remove",
        entityType: "push_subscription",
        entityId: r.id,
        before: { label: r.label },
        after: { motif: PASSWORD_MOTIF, appareil: deviceMark(r.endpoint) },
      });
    return gone.length;
  });
}

/** Cet appareil était-il celui de la personne, retiré par un changement de mot de passe et par rien d'autre depuis ? */
async function mutedByPassword(ctx: AccessContext, endpoint: string, dbx: DB): Promise<boolean> {
  const A = schema.auditLog;
  const [row] = await dbx
    .select({ motif: sql<string | null>`${A.after}->>'motif'` })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.userId, ctx.userId),
        eq(A.entityType, "push_subscription"),
        eq(A.action, "notification.device_remove"),
        sql`${A.after}->>'appareil' = ${deviceMark(endpoint)}`,
        gte(A.createdAt, new Date(Date.now() - 90 * 86_400_000)),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  return row?.motif === PASSWORD_MOTIF;
}

/**
 * Navigateur déjà abonné, à l'ouverture d'ALTAIR. Renvoie son identifiant s'il est enregistré pour cette personne ici ; sinon
 * le remet quand il est déjà le sien dans une autre de ses sociétés, ou quand `mine` (sa propre déconnexion l'a retiré, jamais
 * le bouton « Retirer ») et qu'il n'est rattaché nulle part : jamais pris à une autre personne par une simple visite.
 */
export async function keepPushDevice(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  mine: boolean,
  dbx: DB = defaultDb,
): Promise<string | null> {
  const v = pushSubscriptionSchema.parse(input);
  const rows = await withoutTenant(() =>
    dbx
      .select({ id: S.id, organizationId: S.organizationId, userId: S.userId })
      .from(S)
      .where(eq(S.endpoint, v.endpoint)),
  );
  if (!rows.length)
    return mine || (await mutedByPassword(ctx, v.endpoint, dbx)) ? savePushSubscription(ctx, input, dbx) : null;
  if (rows.some((r) => r.userId !== ctx.userId)) return null;
  // Déjà le sien dans une autre de ses sociétés (rejointe depuis, par exemple) : ajouté ici aussi.
  return rows.find((r) => r.organizationId === ctx.organizationId)?.id ?? savePushSubscription(ctx, input, dbx);
}

/**
 * Appareil d'une application des stores (v0.414, APP-003) : jeton Firebase (Android) ou APNs (iPhone) donné par l'application
 * native. Comme le Web Push : un appareil partagé ne prévient que la dernière personne connectée.
 */
export const nativePushSchema = z.object({
  platform: z.enum(["android", "ios"]),
  token: z.string().trim().min(64).max(4096),
  app: z.string().max(20),
  label: z.string().trim().max(60).optional(),
});

export async function saveNativePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof nativePushSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new NotificationError(m));
  const v = nativePushSchema.parse(input);
  const app = STORE_APPS.find((a) => a.code === v.app);
  if (!app) throw new NotificationError("Application inconnue.");
  const endpoint = nativeEndpoint(v.platform, v.token, app.bundleId);
  if (!endpoint) throw new NotificationError("Jeton de notification refusé.");
  const label = v.label || `${app.storeName} sur ${v.platform === "ios" ? "iPhone/iPad" : "Android"}`;
  await releaseFromOthers(ctx, endpoint, dbx);
  const id = await dbx.transaction(async (tx) => {
    const [prev] = await tx
      .select({ userId: S.userId })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.endpoint, endpoint)));
    const [row] = await tx
      .insert(S)
      .values({ organizationId: ctx.organizationId, userId: ctx.userId, endpoint, p256dh: "", auth: "", label })
      .onConflictDoUpdate({
        target: [S.organizationId, S.endpoint],
        set: {
          userId: ctx.userId,
          label,
          // Même tablette appairée à nouveau (C16-105) : le jeton est le même, la ligne gardait sa vieille date et
          // `pushToHaccpTablets`, qui ne sert que les jetons postérieurs à l'appairage, ne lui envoyait plus rien.
          createdAt: sql`CASE WHEN ${S.userId} <> excluded.user_id OR EXISTS (
            SELECT 1 FROM ${schema.tabletDevices} t
            WHERE t.service_user_id = excluded.user_id AND t.paired_at > ${S.createdAt}
          ) THEN now() ELSE ${S.createdAt} END`,
        },
      })
      .returning({ id: S.id });
    // Jeton renvoyé à chaque ouverture de l'application : une trace seulement quand l'appareil change de main.
    if (prev?.userId !== ctx.userId)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "notification.device_add",
        entityType: "push_subscription",
        entityId: row!.id,
        after: { label },
      });
    return row!.id;
  });
  await attachToMyCompanies(ctx, { endpoint, p256dh: "", auth: "", label }, dbx);
  return id;
}

/**
 * Retire un appareil de toutes les sociétés de la personne : « Retirer » veut dire que ce téléphone ne sonne plus. Le numéro
 * de ligne vient de la page ou du témoin de l'appareil ; seules les lignes de cette personne sont touchées.
 */
async function detachDevice(
  p: { id: string; userId: string; organizationId?: string; after?: Record<string, string> },
  dbx: DB,
): Promise<boolean> {
  return withoutTenant(async () => {
    const [d] = await dbx
      .select({ endpoint: S.endpoint })
      .from(S)
      .where(
        and(
          eq(S.id, p.id),
          eq(S.userId, p.userId),
          p.organizationId ? eq(S.organizationId, p.organizationId) : undefined,
        ),
      );
    if (!d) return false;
    const mine = and(eq(S.endpoint, d.endpoint), eq(S.userId, p.userId));
    const rows = await dbx.select({ id: S.id }).from(S).where(mine);
    for (const { id } of rows)
      await dbx.transaction(async (tx) => {
        const [r] = await tx
          .delete(S)
          .where(and(eq(S.id, id), eq(S.userId, p.userId)))
          .returning({ organizationId: S.organizationId, label: S.label });
        if (r)
          await writeAudit(tx, {
            organizationId: r.organizationId,
            userId: p.userId,
            action: "notification.device_remove",
            entityType: "push_subscription",
            entityId: id,
            before: { label: r.label },
            after: { ...p.after, appareil: deviceMark(d.endpoint) },
          });
      });
    return true;
  });
}

export async function removePushSubscription(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const ok =
    /^[0-9a-f-]{36}$/i.test(id) &&
    (await detachDevice({ id, userId: ctx.userId, organizationId: ctx.organizationId }, dbx));
  if (!ok) throw new NotificationError("Appareil introuvable.", { code: "introuvable" });
}

/**
 * Jeton de notification d'une application des stores oublié à la déconnexion ou à l'appairage du téléphone en tablette
 * (APP-05, v0.539) : le téléphone ne doit plus recevoir les notifications du compte qui l'a quitté. Seule la ligne de ce
 * téléphone (témoin posé à l'enregistrement du jeton) et de cette personne est retirée ; aucune erreur si elle n'existe plus.
 */
export async function forgetNativeDevice(id: string, userId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(userId)) return false;
  return detachDevice({ id, userId, after: { motif: "deconnexion" } }, dbx);
}

/**
 * Ce navigateur a perdu son abonnement sans que la personne le retire : il en a changé seul, ou Google ou Mozilla l'a
 * éteint. `previousId` : appareil enregistré ici la dernière fois (témoin) ; `endpoint` : adresse actuelle, ou null.
 * Jamais vrai après « Retirer » ou une déconnexion (la ligne n'existe plus et rien ne dit qu'elle s'est éteinte).
 */
export async function pushNeedsRenewal(
  ctx: AccessContext,
  previousId: string | null,
  endpoint: string | null,
  dbx: DB = defaultDb,
): Promise<boolean> {
  if (!previousId || !UUID.test(previousId)) return false;
  const [row] = await withoutTenant(() =>
    dbx.select({ userId: S.userId, endpoint: S.endpoint }).from(S).where(eq(S.id, previousId)),
  );
  if (row) return row.userId === ctx.userId && row.endpoint !== endpoint && !isNativeEndpoint(row.endpoint);
  const [lost] = await dbx
    .select({ id: D.id })
    .from(D)
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        eq(D.userId, ctx.userId),
        eq(D.channel, "push"),
        eq(D.status, "echec"),
        sql`${D.payload} ->> 'device' = ${previousId}`,
      ),
    )
    .limit(1);
  return !!lost;
}

/** L'abonnement neuf remplace l'ancien de ce navigateur, dans toutes les sociétés de la personne. */
export async function replacePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  previousId: string | null,
  dbx: DB = defaultDb,
): Promise<string> {
  const v = pushSubscriptionSchema.parse(input);
  const replaced = await pushNeedsRenewal(ctx, previousId, v.endpoint, dbx);
  const id = await savePushSubscription(ctx, v, dbx);
  if (replaced)
    await detachDevice({ id: previousId!, userId: ctx.userId, after: { motif: "abonnement renouvelé" } }, dbx);
  return id;
}
