/**
 * Centre de notifications (v0.101) : un seul point d'envoi pour tous les modules.
 * `dispatchNotification` applique les préférences de chaque personne, sujet par sujet et canal par canal :
 * - cloche (notifications dans ALTAIR) ;
 * - e-mail (file d'envoi Gmail existante, `enqueueMailId`) ;
 * - push (Web Push vers les appareils activés, envoyé juste après la transaction puis par le planificateur) ;
 * - SMS (adaptateur de prestataire ; prestataire simulé tant que le porteur n'en a pas choisi : rien n'est envoyé).
 * Chaque envoi laisse une ligne d'historique (`notification_deliveries`), sans le texte complet.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  memberSubject,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { pathRemoved } from "@/lib/modules/removed";
import {
  CATEGORIES,
  CHANNEL_CODES,
  DEFAULT_TEMPLATES,
  TEMPLATE_LIMITS,
  categoryOf,
  normalizePhone,
  renderFor,
  resolveEnabled,
  unknownVars,
  type Channel,
  type Template,
  type TemplateChannel,
  type TemplateVars,
} from "@/lib/notify/catalog";
import { activeSmsProvider } from "@/lib/notify/sms";
import { generatePushKeys, pushLogTransport, safeEndpoint, sendPush, type PushKeys } from "@/lib/notify/push";
import {
  isNativeEndpoint,
  nativeEndpoint,
  nativePushReady,
  apnsKeyProblem,
  parseNativeEndpoint,
  sendNativePush,
} from "@/lib/notify/native-push";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { loadAccessContext } from "@/lib/services/core/access";
import { activeMailConfig, teamMailConfig, enqueueMailId, type MailConfig } from "@/lib/services/core/mail";
import { DomainError } from "@/lib/errors";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const N = schema.notifications,
  D = schema.notificationDeliveries,
  P = schema.notificationPreferences,
  T = schema.notificationTemplates,
  S = schema.pushSubscriptions;

export class NotificationError extends DomainError {}

export interface NotificationInput {
  /** Sujet du catalogue (planning, absences…) ou ancien `kind` (rangé dans son sujet). */
  category: string;
  /** Valeur de `notifications.kind` (par défaut : le sujet). */
  kind?: string;
  title: string;
  body?: string | null;
  href?: string | null;
  /** Contenu d'e-mail préparé par le module (sinon : modèle). Un modèle personnalisé par l'organisation l'emporte. */
  /** false : l'e-mail de cette notification part déjà autrement (boîte de l'organisation, liste de destinataires). */
  email?:
    | ((p: { firstName: string; link: string | null; cfg: MailConfig }) => { subject: string; text: string })
    | null
    | false;
  /** Modèle de SMS préparé par le module (variables {{…}} acceptées), sinon le modèle par défaut. Un modèle de l'organisation l'emporte. */
  sms?: string | null;
}
export interface DispatchResult {
  inApp: number;
  email: number;
  push: number;
  sms: number;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const maskPhone = (p: string) => `${p.slice(0, 3)} •• •• ${p.slice(-2)}`;
const appUrlFallback = () =>
  process.env.APP_URL
    ? process.env.APP_URL.replace(/\/$/, "")
    : process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN)
      ? `https://${process.env.ALTAIR_DOMAIN}`
      : null;

/**
 * Envoie une notification à des membres de l'organisation (les autres identifiants sont ignorés), dans la transaction
 * de l'action qui la provoque. Ne lève pas d'erreur pour un canal indisponible : l'historique le dit.
 */
export async function dispatchNotification(
  dbx: DB | Tx,
  organizationId: string,
  userIds: readonly string[],
  n: NotificationInput,
): Promise<DispatchResult> {
  const res: DispatchResult = { inApp: 0, email: 0, push: 0, sms: 0 };
  const ids = [...new Set(userIds)];
  if (!ids.length) return res;
  const cat = categoryOf(n.category);
  const title = n.title.slice(0, 200),
    body = (n.body ?? "").slice(0, 500),
    // Page retirée d'ALTAIR : la notification part sans lien, au lieu d'ouvrir l'accueil sans explication.
    href = n.href && !pathRemoved(n.href.split(/[?#]/)[0]!) ? n.href : null;
  const people = await dbx
    .select({
      id: schema.users.id,
      email: schema.users.email,
      name: schema.users.displayName,
      phone: schema.users.notificationPhone,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(
      and(
        eq(schema.memberships.organizationId, organizationId),
        inArray(schema.users.id, ids),
        isNull(schema.users.disabledAt),
      ),
    );
  if (!people.length) return res;
  const prefs = await dbx
    .select()
    .from(P)
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.category, cat.code),
        inArray(
          P.userId,
          people.map((p) => p.id),
        ),
      ),
    );
  const saved = (u: string, c: Channel) => prefs.find((p) => p.userId === u && p.channel === c)?.enabled;
  const want = (u: string, c: Channel) => resolveEnabled(cat.code, c, saved(u, c));
  // Personnalisation des modèles retirée (v0.569, demande du porteur du 18/12/2026) : le texte par défaut part toujours ;
  // les modèles déjà enregistrés sont gardés en base mais plus utilisés.
  const tpl = (_c: TemplateChannel): Template | null => null;
  const [org] = await dbx
    .select({ name: schema.organizations.name, isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  const mailByCentre = cat.channels.email.mode === "choice" && n.email !== false;
  const needsMail = mailByCentre && people.some((p) => want(p.id, "email"));
  const cfg = needsMail ? await teamMailConfig(organizationId, dbx) : null;
  // Démonstration : rien ne part vers un téléphone (cloche seulement).
  const pushUsers = org?.isDemo && !pushLogTransport() ? [] : people.filter((p) => want(p.id, "push")).map((p) => p.id);
  const subs = pushUsers.length
    ? await dbx
        .select({ id: S.id, userId: S.userId })
        .from(S)
        .where(and(eq(S.organizationId, organizationId), inArray(S.userId, pushUsers)))
    : [];
  const sms = activeSmsProvider();
  const base = { organizationId, category: cat.code, title };

  for (const p of people) {
    const link = href ? `${cfg?.appUrl ?? appUrlFallback() ?? ""}${href}` : null;
    const vars: TemplateVars = {
      prenom: firstName(p.name),
      titre: title,
      message: body,
      lien: link ?? "",
      organisation: org?.name ?? "",
      expediteur: cfg?.senderName ?? "ALTAIR",
    };
    // Cloche
    if (want(p.id, "in_app")) {
      const [row] = await dbx
        .insert(N)
        .values({ organizationId, userId: p.id, kind: n.kind ?? cat.code, title, body: body || null, href })
        .returning({ id: N.id });
      await dbx.insert(D).values({
        ...base,
        userId: p.id,
        channel: "in_app",
        status: "envoye",
        notificationId: row!.id,
        sentAt: new Date(),
      });
      res.inApp++;
    } else await dbx.insert(D).values({ ...base, userId: p.id, channel: "in_app", status: "desactive" });
    // E-mail (seulement si le centre le gère pour ce sujet)
    if (mailByCentre) {
      if (!want(p.id, "email"))
        await dbx.insert(D).values({ ...base, userId: p.id, channel: "email", status: "desactive" });
      else if (!cfg)
        await dbx.insert(D).values({
          ...base,
          userId: p.id,
          channel: "email",
          status: "indisponible",
          error:
            "Aucune boîte Gmail connectée (Équipe › E-mails) et boîte ALTAIR indisponible ou limite d'envoi atteinte.",
        });
      else {
        const custom = tpl("email");
        const m = custom
          ? (({ subject, body: text }) => ({ subject, text }))(renderFor("email", custom, vars))
          : n.email
            ? n.email({ firstName: firstName(p.name), link, cfg })
            : (({ subject, body: text }) => ({ subject, text }))(renderFor("email", DEFAULT_TEMPLATES.email, vars));
        const id = await enqueueMailId(
          dbx,
          organizationId,
          { kind: n.kind ?? cat.code, to: p.email, subject: m.subject, text: m.text },
          cfg,
        );
        await dbx.insert(D).values({
          ...base,
          userId: p.id,
          channel: "email",
          status: id ? "en_attente" : "echec",
          emailOutboxId: id,
          error: id ? null : "Adresse e-mail invalide.",
        });
        if (id) res.email++;
      }
    }
    // Push : une ligne par appareil, envoyée après la transaction
    if (cat.channels.push.mode !== "none" && cat.channels.push.mode !== "elsewhere" && want(p.id, "push")) {
      const m = renderFor("push", tpl("push") ?? DEFAULT_TEMPLATES.push, vars);
      for (const s of subs.filter((x) => x.userId === p.id)) {
        await dbx.insert(D).values({
          ...base,
          userId: p.id,
          channel: "push",
          status: "en_attente",
          pushSubscriptionId: s.id,
          payload: { body: m.body || m.subject, href },
          title: (m.subject || title).slice(0, 200),
        });
        res.push++;
      }
    }
    // SMS : prestataire simulé, rien ne part
    if (cat.channels.sms.mode === "choice" && want(p.id, "sms") && p.phone) {
      const m = renderFor("sms", tpl("sms") ?? (n.sms ? { subject: "", body: n.sms } : DEFAULT_TEMPLATES.sms), vars);
      const r = await sms.send(p.phone, m.body);
      await dbx.insert(D).values({
        ...base,
        userId: p.id,
        channel: "sms",
        status: r.status,
        target: maskPhone(p.phone),
        provider: sms.code,
        error: r.error,
        sentAt: r.status === "echec" ? null : new Date(),
      });
      res.sms++;
    }
  }
  if (res.push) schedulePushFlush();
  return res;
}

/** Membres actifs ayant un droit (et l'accès à l'établissement, s'il est donné) : destinataires d'une notification d'équipe. */
export async function membersWith(
  dbx: DB | Tx,
  organizationId: string,
  permission: Permission,
  establishmentId?: string | null,
  exceptUserId?: string | null,
): Promise<string[]> {
  const rows = await dbx
    .select({
      u: schema.memberships.userId,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, organizationId), isNull(schema.users.disabledAt)));
  const out: string[] = [];
  for (const r of rows) {
    if (r.u === exceptUserId || !hasPermission(memberSubject(r), permission)) continue;
    if (establishmentId) {
      const c = await loadAccessContext(r.u, organizationId, dbx as DB);
      if (!c || !canAccessEstablishment(c, establishmentId)) continue;
    }
    out.push(r.u);
  }
  return out;
}

/* ──────────────── Push : clés, envoi, file ──────────────── */

/** Clés VAPID de la plateforme : créées au premier besoin, clé privée chiffrée. null sans clé de chiffrement. */
export async function pushKeys(dbx: DB | Tx = defaultDb): Promise<PushKeys | null> {
  if (!encryptionAvailable()) return null;
  const read = async () =>
    (
      await dbx
        .select({ pub: schema.platformSettings.vapidPublicKey, priv: schema.platformSettings.vapidPrivateEnc })
        .from(schema.platformSettings)
        .where(eq(schema.platformSettings.id, 1))
    )[0];
  let row = await read();
  if (!row?.pub || !row.priv) {
    const k = generatePushKeys();
    await dbx.insert(schema.platformSettings).values({ id: 1 }).onConflictDoNothing();
    // Deux créations simultanées : seule la première est gardée (condition « encore vide »).
    await dbx
      .update(schema.platformSettings)
      .set({ vapidPublicKey: k.publicKey, vapidPrivateEnc: seal(k.privateKey) })
      .where(and(eq(schema.platformSettings.id, 1), isNull(schema.platformSettings.vapidPublicKey)));
    row = await read();
  }
  return row?.pub && row.priv ? { publicKey: row.pub, privateKey: open(row.priv) } : null;
}

export const PUSH_RETRY_MIN = [1, 5, 30] as const;
const PUSH_MAX_ATTEMPTS = PUSH_RETRY_MIN.length + 1;
/** Une notification push non partie après 24 h n'a plus d'intérêt (durée de vie donnée au service de notification). */
const PUSH_EXPIRY_MS = 24 * 3600_000;

const vapidSubject = () => {
  const u = appUrlFallback();
  return u?.startsWith("https://") ? u : "mailto:notifications@altair.invalid";
};

/** Envoie les push en attente (toutes organisations). Ne lève jamais d'erreur. Réservation des lignes comme la file d'e-mails. */
export async function deliverPendingPush(
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  let sent = 0,
    failed = 0;
  try {
    // Trop vieilles : abandonnées.
    await dbx
      .update(D)
      .set({ status: "echec", error: "Non envoyée sous 24 h.", payload: null })
      .where(
        and(
          eq(D.channel, "push"),
          eq(D.status, "en_attente"),
          lt(D.createdAt, new Date(now.getTime() - PUSH_EXPIRY_MS)),
        ),
      );
    // Clés VAPID : seulement pour le Web Push (navigateurs) ; les applications des stores ont leurs propres clés (v0.414).
    const keys = await pushKeys(dbx);
    const lease = new Date(now.getTime() + 2 * 60_000);
    const rows = await dbx.transaction(async (tx) => {
      const r = await tx
        .select({ d: D, s: S })
        .from(D)
        .leftJoin(S, eq(S.id, D.pushSubscriptionId))
        .where(
          and(
            eq(D.channel, "push"),
            eq(D.status, "en_attente"),
            or(isNull(D.nextAttemptAt), lte(D.nextAttemptAt, now)),
          ),
        )
        .orderBy(asc(D.createdAt))
        .limit(200)
        .for("update", { of: D, skipLocked: true });
      if (r.length)
        await tx
          .update(D)
          .set({ nextAttemptAt: lease })
          .where(
            inArray(
              D.id,
              r.map((x) => x.d.id),
            ),
          );
      return r;
    });
    for (const { d, s } of rows) {
      if (!s || !d.payload) {
        await dbx
          .update(D)
          .set({ status: "echec", error: "Appareil retiré avant l'envoi.", payload: null })
          .where(eq(D.id, d.id));
        failed++;
        continue;
      }
      const message = { title: d.title, body: d.payload.body, href: d.payload.href, tag: d.category };
      const native = isNativeEndpoint(s.endpoint) ? parseNativeEndpoint(s.endpoint) : null;
      if (!isNativeEndpoint(s.endpoint) && !keys) continue; // Web Push sans clé de chiffrement : reste en attente (abandonné après 24 h).
      const out = isNativeEndpoint(s.endpoint)
        ? native
          ? await sendNativePush(native, message, pushLogTransport())
          : { ok: false as const, gone: true, error: "Adresse d'appareil illisible." }
        : await sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, message, keys!, vapidSubject());
      const attempts = d.attempts + 1;
      if (out.ok) {
        await dbx
          .update(D)
          .set({ status: "envoye", attempts, sentAt: new Date(), payload: null, error: null, nextAttemptAt: null })
          .where(eq(D.id, d.id));
        await dbx.update(S).set({ lastSuccessAt: new Date() }).where(eq(S.id, s.id));
        sent++;
      } else if (out.gone || attempts >= PUSH_MAX_ATTEMPTS) {
        await dbx
          .update(D)
          .set({ status: "echec", attempts, error: out.error, payload: null, nextAttemptAt: null })
          .where(eq(D.id, d.id));
        if (out.gone) await dbx.delete(S).where(eq(S.id, s.id));
        failed++;
      } else {
        await dbx
          .update(D)
          .set({
            attempts,
            error: out.error,
            nextAttemptAt: new Date(now.getTime() + (PUSH_RETRY_MIN[attempts - 1] ?? 30) * 60_000),
          })
          .where(eq(D.id, d.id));
      }
    }
  } catch (e) {
    console.error("[notifications push]", e);
  }
  return { sent, failed };
}

const g = globalThis as { __altairPushFlush?: NodeJS.Timeout | null };
/** Envoi des push juste après la transaction qui les a créés (2 s), sans attendre la passe du planificateur. */
function schedulePushFlush() {
  if (process.env.ALTAIR_ENV === "test" || g.__altairPushFlush) return;
  g.__altairPushFlush = setTimeout(() => {
    g.__altairPushFlush = null;
    void deliverPendingPush();
  }, 2000);
  g.__altairPushFlush.unref?.();
}

/**
 * AP2-11 (audit applis, v0.776) : alerte poussée aussi vers les tablettes et téléphones HACCP appairés de l'établissement
 * (sans compte : jeton rangé sous le compte technique de l'appareil, voir saveTabletPushAction). Seulement les jetons
 * enregistrés depuis le dernier appairage : un ancien téléphone ré-appairé ailleurs ne reçoit plus rien. Rien en
 * démonstration (comme les comptes).
 */
export async function pushToHaccpTablets(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  n: { title: string; body?: string | null; href?: string | null; category?: string },
): Promise<number> {
  const T = schema.tabletDevices;
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!org || (org.isDemo && !pushLogTransport())) return 0;
  const rows = await dbx
    .select({ id: S.id, userId: S.userId })
    .from(S)
    .innerJoin(T, eq(T.serviceUserId, S.userId))
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(T.organizationId, organizationId),
        eq(T.establishmentId, establishmentId),
        eq(T.mode, "haccp"),
        isNotNull(T.pairedAt),
        isNull(T.revokedAt),
        gte(S.createdAt, T.pairedAt),
      ),
    );
  const title = n.title.slice(0, 200);
  for (const r of rows)
    await dbx.insert(D).values({
      organizationId,
      category: n.category ?? "hygiene",
      title,
      userId: r.userId,
      channel: "push",
      status: "en_attente",
      pushSubscriptionId: r.id,
      payload: { body: (n.body ?? "").slice(0, 500), href: n.href ?? null },
    });
  if (rows.length) schedulePushFlush();
  return rows.length;
}

/** Historique de plus de 180 jours effacé (planificateur). */
export async function purgeOldDeliveries(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const r = await dbx
    .delete(D)
    .where(lt(D.createdAt, new Date(now.getTime() - 180 * 86_400_000)))
    .returning({ id: D.id });
  return r.length;
}

/* ──────────────── Préférences (chaque personne pour elle-même) ──────────────── */

export async function getPreferences(ctx: AccessContext, dbx: DB = defaultDb) {
  const [prefs, [me], subs, cfg] = await Promise.all([
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.userId, ctx.userId))),
    dbx.select({ phone: schema.users.notificationPhone }).from(schema.users).where(eq(schema.users.id, ctx.userId)),
    dbx
      .select({
        id: S.id,
        label: S.label,
        createdAt: S.createdAt,
        lastSuccessAt: S.lastSuccessAt,
        endpoint: S.endpoint,
      })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.userId, ctx.userId)))
      .orderBy(asc(S.createdAt)),
    activeMailConfig(ctx.organizationId, dbx),
  ]);
  const sms = activeSmsProvider();
  // Lot 3 de l'audit Achats (A-19) : pour chaque appareil, le dernier refus d'envoi plus récent que le dernier envoi réussi
  // (jeton périmé, clé absente…), pour voir d'un coup d'œil si le téléphone reçoit vraiment.
  const errors = subs.length
    ? await dbx
        .select({ sub: D.pushSubscriptionId, error: D.error, at: D.createdAt })
        .from(D)
        .where(
          and(
            eq(D.organizationId, ctx.organizationId),
            eq(D.channel, "push"),
            inArray(
              D.pushSubscriptionId,
              subs.map((x) => x.id),
            ),
            isNotNull(D.error),
          ),
        )
        .orderBy(desc(D.createdAt))
        .limit(50)
    : [];
  const ready = nativePushReady();
  const deviceIssue = (d: (typeof subs)[number]): string | null => {
    const target = isNativeEndpoint(d.endpoint) ? parseNativeEndpoint(d.endpoint) : null;
    if (target?.kind === "fcm" && !ready.android) return "Clé d'envoi Android (Firebase) absente du serveur.";
    if (target?.kind === "apns" && !ready.ios) return apnsKeyProblem() ?? "Clé d'envoi Apple absente du serveur.";
    const e = errors.find((x) => x.sub === d.id);
    if (e && (!d.lastSuccessAt || e.at > d.lastSuccessAt)) return `Dernier envoi refusé : ${e.error}`;
    return null;
  };
  return {
    categories: CATEGORIES.map((c) => ({
      code: c.code,
      label: c.label,
      description: c.description,
      modules: c.modules,
      retired: c.retired,
      channels: CHANNEL_CODES.map((ch) => {
        const rule = c.channels[ch];
        const s = prefs.find((p) => p.category === c.code && p.channel === ch)?.enabled;
        return {
          channel: ch,
          mode: rule.mode,
          enabled: resolveEnabled(c.code, ch, s),
          where: rule.mode === "elsewhere" ? rule.where : null,
          href: rule.mode === "elsewhere" ? rule.href : null,
        };
      }),
    })),
    phone: me?.phone ?? null,
    devices: subs.map(({ endpoint, ...d }) => ({
      ...d,
      issue: deviceIssue({ endpoint, ...d }),
      endpointHint: isNativeEndpoint(endpoint) ? "application des stores" : new URL(endpoint).hostname,
    })),
    mailActive: !!cfg,
    pushAvailable: encryptionAvailable(),
    sms: { provider: sms.label, real: sms.real },
  };
}

const prefSchema = z.object({
  category: z.string().max(40),
  channel: z.enum(["in_app", "email", "push", "sms"]),
  enabled: z.boolean(),
});

export async function setPreference(ctx: AccessContext, input: z.input<typeof prefSchema>, dbx: DB = defaultDb) {
  const v = prefSchema.parse(input);
  const cat = CATEGORIES.find((c) => c.code === v.category);
  if (!cat) throw new NotificationError("Sujet inconnu.");
  if (cat.channels[v.channel].mode !== "choice")
    throw new NotificationError("Ce canal ne se règle pas ici pour ce sujet.");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        category: v.category,
        channel: v.channel,
        enabled: v.enabled,
      })
      .onConflictDoUpdate({
        target: [P.organizationId, P.userId, P.category, P.channel],
        set: { enabled: v.enabled, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.preference",
      entityType: "user",
      entityId: ctx.userId,
      after: v,
    });
  });
}

export async function setNotificationPhone(ctx: AccessContext, raw: string, dbx: DB = defaultDb) {
  const trimmed = raw.trim();
  const phone = trimmed ? normalizePhone(trimmed) : null;
  if (trimmed && !phone)
    throw new NotificationError("Numéro invalide : écrivez-le au format 06 12 34 56 78 ou +33 6 12 34 56 78.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.users).set({ notificationPhone: phone }).where(eq(schema.users.id, ctx.userId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.phone",
      entityType: "user",
      entityId: ctx.userId,
      after: { set: !!phone },
    });
  });
  return phone;
}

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

export async function savePushSubscription(
  ctx: AccessContext,
  input: z.input<typeof pushSubscriptionSchema>,
  dbx: DB = defaultDb,
) {
  const v = pushSubscriptionSchema.parse(input);
  if (!safeEndpoint(v.endpoint)) throw new NotificationError("Adresse de notification refusée.");
  const label = v.label || "Appareil";
  return dbx.transaction(async (tx) => {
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
        target: S.endpoint,
        set: {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          p256dh: v.keys.p256dh,
          auth: v.keys.auth,
          label,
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
  const v = nativePushSchema.parse(input);
  const app = STORE_APPS.find((a) => a.code === v.app);
  if (!app) throw new NotificationError("Application inconnue.");
  const endpoint = nativeEndpoint(v.platform, v.token, app.bundleId);
  if (!endpoint) throw new NotificationError("Jeton de notification refusé.");
  const label = v.label || `${app.storeName} sur ${v.platform === "ios" ? "iPhone/iPad" : "Android"}`;
  // Téléphone passé d'une société à une autre (audit ChatGPT SEC-08) : l'isolation empêche de réécrire la ligne de
  // l'ancienne société ; ce traitement de plateforme, limité à CE jeton, la retire d'abord (trace dans l'ancienne société).
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const gone = await tx
        .delete(S)
        .where(and(eq(S.endpoint, endpoint), sql`${S.organizationId} <> ${ctx.organizationId}`))
        .returning({ id: S.id, organizationId: S.organizationId, userId: S.userId });
      for (const g of gone)
        await writeAudit(tx, {
          organizationId: g.organizationId,
          userId: g.userId,
          action: "notification.device_remove",
          entityType: "push_subscription",
          entityId: g.id,
          after: { reason: "appareil relié à une autre société" },
        });
    }),
  );
  return dbx.transaction(async (tx) => {
    const [prev] = await tx
      .select({ userId: S.userId, organizationId: S.organizationId })
      .from(S)
      .where(eq(S.endpoint, endpoint));
    const [row] = await tx
      .insert(S)
      .values({ organizationId: ctx.organizationId, userId: ctx.userId, endpoint, p256dh: "", auth: "", label })
      .onConflictDoUpdate({
        target: S.endpoint,
        set: { organizationId: ctx.organizationId, userId: ctx.userId, label },
      })
      .returning({ id: S.id });
    // Jeton renvoyé à chaque ouverture de l'application : une trace seulement quand l'appareil change de main.
    if (!prev || prev.userId !== ctx.userId || prev.organizationId !== ctx.organizationId)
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
}

export async function removePushSubscription(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  await dbx.transaction(async (tx) => {
    const r = await tx
      .delete(S)
      .where(and(eq(S.id, id), eq(S.organizationId, ctx.organizationId), eq(S.userId, ctx.userId)))
      .returning({ id: S.id });
    if (!r.length) throw new NotificationError("Appareil introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.device_remove",
      entityType: "push_subscription",
      entityId: id,
    });
  });
}

/**
 * Jeton de notification d'une application des stores oublié à la déconnexion ou à l'appairage du téléphone en tablette
 * (APP-05, v0.539) : le téléphone ne doit plus recevoir les notifications du compte qui l'a quitté. Seule la ligne de ce
 * téléphone (témoin posé à l'enregistrement du jeton) et de cette personne est retirée ; aucune erreur si elle n'existe plus.
 */
export async function forgetNativeDevice(id: string, userId: string, dbx: DB = defaultDb): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(userId)) return false;
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .delete(S)
      .where(and(eq(S.id, id), eq(S.userId, userId)))
      .returning({ id: S.id, organizationId: S.organizationId, label: S.label });
    if (!r) return false;
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId,
      action: "notification.device_remove",
      entityType: "push_subscription",
      entityId: r.id,
      before: { label: r.label },
      after: { motif: "deconnexion" },
    });
    return true;
  });
}

/** Notification d'essai envoyée à soi-même sur tous ses canaux activés. */
export async function sendTestNotification(ctx: AccessContext, dbx: DB = defaultDb) {
  const r = await dbx.transaction(async (tx) => {
    const out = await dispatchNotification(tx, ctx.organizationId, [ctx.userId], {
      category: "systeme",
      kind: "test",
      title: "Notification d'essai",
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
  return r;
}

/* ──────────────── Modèles (organisation) ──────────────── */

const TEMPLATE_PERMISSION = "members.manage" as const;

export async function listTemplates(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  const rows = await dbx.select().from(T).where(eq(T.organizationId, ctx.organizationId));
  return CATEGORIES.map((c) => ({
    code: c.code,
    label: c.label,
    channels: (["email", "push", "sms"] as const)
      .filter((ch) => c.channels[ch].mode === "choice" || c.channels[ch].mode === "always")
      .map((ch) => {
        const r = rows.find((x) => x.category === c.code && x.channel === ch);
        return {
          channel: ch,
          custom: !!r,
          subject: r?.subject ?? DEFAULT_TEMPLATES[ch].subject,
          body: r?.body ?? DEFAULT_TEMPLATES[ch].body,
          updatedAt: r?.updatedAt ?? null,
          limits: TEMPLATE_LIMITS[ch],
        };
      }),
  }));
}

const templateSchema = z.object({
  category: z.string().max(40),
  channel: z.enum(["email", "push", "sms"]),
  subject: z.string().max(200).default(""),
  body: z.string().trim().min(1, "Le texte est vide.").max(5000),
});

export async function saveTemplate(ctx: AccessContext, input: z.input<typeof templateSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  const v = templateSchema.parse(input);
  if (!CATEGORIES.some((c) => c.code === v.category)) throw new NotificationError("Sujet inconnu.");
  const lim = TEMPLATE_LIMITS[v.channel];
  const subject = lim.subject ? v.subject.trim() : "";
  if (subject.length > lim.subject || v.body.length > lim.body)
    throw new NotificationError(`Texte trop long pour ce canal (${lim.body} caractères au plus).`);
  if (v.channel === "email" && !subject) throw new NotificationError("L'objet de l'e-mail est vide.");
  const bad = unknownVars(`${subject} ${v.body}`);
  if (bad.length) throw new NotificationError(`Variable inconnue : {{${bad[0]}}}.`);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        category: v.category,
        channel: v.channel,
        subject,
        body: v.body,
        updatedBy: ctx.userId,
      })
      .onConflictDoUpdate({
        target: [T.organizationId, T.category, T.channel],
        set: { subject, body: v.body, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.template_save",
      entityType: "notification_template",
      after: { category: v.category, channel: v.channel },
    });
  });
}

export async function resetTemplate(
  ctx: AccessContext,
  category: string,
  channel: TemplateChannel,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, TEMPLATE_PERMISSION);
  await dbx.transaction(async (tx) => {
    await tx
      .delete(T)
      .where(and(eq(T.organizationId, ctx.organizationId), eq(T.category, category), eq(T.channel, channel)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.template_reset",
      entityType: "notification_template",
      after: { category, channel },
    });
  });
}

/* ──────────────── Historique ──────────────── */

export async function listDeliveries(
  ctx: AccessContext,
  opts: { all?: boolean; channel?: string | null; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  if (opts.all) assertPermission(ctx, TEMPLATE_PERMISSION);
  const conds = [eq(D.organizationId, ctx.organizationId)];
  if (!opts.all) conds.push(eq(D.userId, ctx.userId));
  if (opts.channel && (CHANNEL_CODES as readonly string[]).includes(opts.channel))
    conds.push(eq(D.channel, opts.channel));
  const rows = await dbx
    .select({
      d: D,
      who: schema.users.displayName,
      mailStatus: schema.emailOutbox.status,
      mailError: schema.emailOutbox.lastError,
      mailSentAt: schema.emailOutbox.sentAt,
    })
    .from(D)
    .leftJoin(schema.users, eq(schema.users.id, D.userId))
    .leftJoin(schema.emailOutbox, eq(schema.emailOutbox.id, D.emailOutboxId))
    .where(and(...conds))
    .orderBy(desc(D.createdAt))
    .limit(Math.min(opts.limit ?? 100, 300));
  return rows.map(({ d, who, mailStatus, mailError, mailSentAt }) => {
    // E-mail : l'état réel est celui de la file d'envoi.
    const status =
      d.channel === "email" && d.emailOutboxId && mailStatus
        ? mailStatus === "envoye"
          ? "envoye"
          : mailStatus === "echec"
            ? "echec"
            : "en_attente"
        : d.status;
    return {
      id: d.id,
      createdAt: d.createdAt,
      who: who ?? "—",
      category: categoryOf(d.category).label,
      channel: d.channel,
      status,
      title: d.title,
      target: d.target,
      error: d.channel === "email" && mailError ? mailError : d.error,
      sentAt: d.channel === "email" ? (mailSentAt ?? d.sentAt) : d.sentAt,
    };
  });
}
