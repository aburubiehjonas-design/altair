import { eq, and, isNull, sql, lte, asc, inArray, lt, or, gte, isNotNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { encryptionAvailable, seal, open } from "@/lib/auth/secret-box";
import { TEMPLATE_LIMITS } from "@/lib/notify/catalog";
import { type PushKeys, generatePushKeys, pushLogTransport, sendPush } from "@/lib/notify/push";
import { isNativeEndpoint, parseNativeEndpoint, sendNativePush } from "@/lib/notify/native-push";
import { privatePushBody, privatePushTitle } from "@/lib/notify/private-push";
import { cutText } from "@/lib/format/couper";
import {
  untilMorning,
  pushTag,
  pushLevel,
  GROUP_WAIT_MS,
  GROUP_OVER,
  NIGHT_SUMMARY_OVER,
  nightSummary,
} from "@/lib/notify/priority";
import { companyHref } from "@/lib/notify/notification-href";
import { noteApresEnvoi } from "@/lib/notify/note-envoi";
import { createFlusher } from "@/lib/notify/flusher";
import { withoutTenant } from "@/lib/db/tenant";
import { controleDesAlertes } from "@/lib/services/core/alerte-permise";
import { comptesActifs, organisationOuverte } from "@/lib/services/core/access";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { forwardLostPush, moveWaitingPush, resendToNewerDevice } from "@/lib/services/core/telephone-perdu";
import { type Tx, appUrlFallback, D, S, O, N } from "@/lib/services/core/notification-commun";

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
    // Réglage d'ALTAIR, en lecture seule pour les restaurants (scripts/db-roles.ts) : écrit hors isolation.
    await withoutTenant(async () => {
      await dbx.insert(schema.platformSettings).values({ id: 1 }).onConflictDoNothing();
      // Deux créations simultanées : seule la première est gardée (condition « encore vide »).
      await dbx
        .update(schema.platformSettings)
        .set({ vapidPublicKey: k.publicKey, vapidPrivateEnc: seal(k.privateKey) })
        .where(and(eq(schema.platformSettings.id, 1), isNull(schema.platformSettings.vapidPublicKey)));
    });
    row = await read();
  }
  return row?.pub && row.priv ? { publicKey: row.pub, privateKey: open(row.priv) } : null;
}

export const PUSH_RETRY_MIN = [1, 5, 30] as const;
export const TEST_TITLE = "Notification d'essai";
const PUSH_MAX_ATTEMPTS = PUSH_RETRY_MIN.length + 1;
/** Une notification push non partie après 24 h n'a plus d'intérêt (durée de vie donnée au service de notification). */
const PUSH_EXPIRY_MS = 24 * 3600_000;

const vapidSubject = () => {
  const u = appUrlFallback();
  return u?.startsWith("https://") ? u : "mailto:notifications@altair.invalid";
};

const PUSH_BATCH = 50;
const PUSH_PARALLEL = 10;
const PUSH_ROUNDS = 40;

/** Membre actif de la société, ou tablette encore reliée (elle n'a pas d'accès de membre). */
async function stillReachable(dbx: DB, organizationId: string, userId: string, category: string): Promise<boolean> {
  const M = schema.memberships,
    U = schema.users,
    T = schema.tabletDevices;
  const [member] = await dbx
    .select({ id: M.id })
    .from(M)
    .innerJoin(U, eq(U.id, M.userId))
    .where(
      and(
        eq(M.organizationId, organizationId),
        eq(M.userId, userId),
        isNull(U.disabledAt),
        (category === "securite" ? comptesActifs : organisationOuverte)(M.organizationId),
      ),
    )
    .limit(1);
  if (member) return true;
  const [tablet] = await dbx
    .select({ id: T.id })
    .from(T)
    .where(
      and(
        eq(T.organizationId, organizationId),
        eq(T.serviceUserId, userId),
        isNull(T.revokedAt),
        organisationOuverte(T.organizationId),
      ),
    )
    .limit(1);
  return !!tablet;
}

/** Un push réservé : envoi, puis résultat écrit (parti, refusé pour de bon, ou nouvel essai plus tard). */
export async function deliverOnePush(
  dbx: DB,
  d: typeof D.$inferSelect,
  s: typeof S.$inferSelect | null,
  readAt: Date | null,
  keys: PushKeys | null,
  now: Date,
): Promise<"envoye" | "echec" | "plus_tard" | "deja_lue"> {
  // Nouvel essai ou envoi retardé par une panne : ce qui a été lu ou réglé entre-temps ne sonne plus. Sauf la sécurité du
  // compte : quelqu'un d'autre a pu la lire avec le mot de passe volé.
  if (readAt && d.payload?.kind !== "test" && d.category !== "securite") {
    await dbx
      .update(D)
      .set({ status: "desactive", error: "Déjà lue dans ALTAIR avant l'envoi.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "deja_lue";
  }
  if (!s || !d.payload) {
    await dbx
      .update(D)
      .set({ status: "echec", error: "Appareil retiré avant l'envoi.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "echec";
  }
  // Téléphone partagé passé à un autre compte entre-temps (un push de nuit attend jusqu'à 8 h) : rien de l'ancien ne s'y affiche.
  if (s.userId !== d.userId || s.organizationId !== d.organizationId) {
    await dbx
      .update(D)
      .set({ status: "echec", error: "Appareil passé à un autre compte.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "echec";
  }
  // Décidé en soirée, mais son envoi a glissé dans la nuit : 7 h, comme une alerte née la nuit.
  const morning = d.payload.quiet ? untilMorning(d.payload.kind ?? "", now) : null;
  if (morning) {
    await dbx
      .update(D)
      .set({ attempts: 0, nextAttemptAt: morning, payload: { ...d.payload, night: true } })
      .where(eq(D.id, d.id));
    return "plus_tard";
  }
  // Accès retiré ou réduit, ou compte fermé entre-temps (alerte de nuit gardée jusqu'à 8 h) : plus rien de la société n'arrive.
  if (!(await stillReachable(dbx, d.organizationId, s.userId, d.category)) || !(await controleDesAlertes(dbx)(d))) {
    await dbx
      .update(D)
      .set({ status: "echec", error: "Accès retiré avant l'envoi.", payload: null, nextAttemptAt: null })
      .where(eq(D.id, d.id));
    return "echec";
  }
  // Appareil rattaché à plusieurs sociétés : dire laquelle, et y ouvrir la page (la dernière ouverte peut être une autre).
  const [n] = await dbx
    .select({
      n: sql<number>`count(*)::int`,
      name: sql<string>`max(${O.name}) filter (where ${O.id} = ${s.organizationId})`,
    })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(eq(S.endpoint, s.endpoint));
  const many = !!n && n.n > 1;
  // Écrit ici, pas à la mise en file : la file se règle en comparant le texte complet, et l'étiquette en dépend.
  const body = privatePushBody(d.payload.kind, d.payload.body);
  const message = {
    title: privatePushTitle(d.payload.kind, d.title),
    body: many ? `${n.name}${body ? ` · ${body}` : ""}` : body,
    href: many ? companyHref(s.organizationId, d.payload.href) : d.payload.href,
    tag: pushTag(
      d.category,
      d.title,
      many ? `${s.organizationId}${d.payload.href ?? ""}` : d.payload.href,
      d.payload.body,
      d.payload.kind,
    ),
    category: d.category,
    level: d.payload.sansSon ? "discret" : pushLevel(d.category, d.payload.kind),
    ...(d.notificationId ? { notice: d.notificationId } : {}),
  };
  const isNative = isNativeEndpoint(s.endpoint);
  const native = isNative ? parseNativeEndpoint(s.endpoint) : null;
  if (!isNative && !keys) return "plus_tard"; // Web Push sans clé de chiffrement : reste en attente (abandonné après 24 h).
  const out = isNative
    ? native
      ? await sendNativePush(native, message, pushLogTransport())
      : { ok: false as const, gone: true, error: "Adresse d'appareil illisible." }
    : await sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, message, keys!, vapidSubject());
  const attempts = d.attempts + 1;
  if (out.ok) {
    // Déjà sur le téléphone : si la base refuse l'écriture à cet instant, on réessaie d'écrire, jamais d'envoyer (C16-187).
    await noteApresEnvoi("push", () =>
      dbx
        .update(D)
        .set({ status: "envoye", attempts, sentAt: new Date(), payload: null, error: null, nextAttemptAt: null })
        .where(eq(D.id, d.id)),
    );
    await dbx
      .update(S)
      .set({ lastSuccessAt: new Date() })
      .where(eq(S.id, s.id))
      .catch((e) => console.error("[notifications push] dernier envoi", e));
    return "envoye";
  }
  if (out.gone || attempts >= PUSH_MAX_ATTEMPTS) {
    await dbx
      .update(D)
      .set({
        status: "echec",
        attempts,
        error: out.error,
        // L'appareil est retiré : son nom reste ici, pour que les réglages disent lequel ne reçoit plus rien, et son
        // identifiant, pour que ce navigateur puisse prendre un abonnement neuf (pushNeedsRenewal).
        payload: out.gone ? { body: "", href: null, device: s.id } : null,
        nextAttemptAt: null,
        ...(out.gone ? { target: s.label } : {}),
      })
      .where(eq(D.id, d.id));
    if (out.gone) {
      await dbx.delete(S).where(eq(S.id, s.id));
      // L'échec est déjà écrit : une erreur ici ne relance pas l'envoi.
      await resendToNewerDevice(d, dbx, now)
        .then(async (again) => {
          if (!again && (await forwardLostPush(d, s.label, dbx, now))) scheduleMailFlush(d.organizationId);
        })
        .catch((e) => console.error("[notifications push] dernier téléphone perdu", e));
    }
    return "echec";
  }
  await dbx
    .update(D)
    .set({
      attempts,
      error: out.error,
      nextAttemptAt: new Date(now.getTime() + (PUSH_RETRY_MIN[attempts - 1] ?? 30) * 60_000),
    })
    .where(eq(D.id, d.id));
  return "plus_tard";
}

/**
 * Au matin, avant l'envoi des push gardés la nuit : ceux déjà lus dans ALTAIR ne sonnent plus, et au-delà de trois sur un
 * même appareil, un seul les résume. Tous restent dans la cloche. Même règle, au-delà de deux, pour les rappels de la journée
 * partis dans la même passe (C16-120) : le premier arrivé à son heure emmène les autres.
 */
async function groupPush(dbx: DB, now: Date, mode: "night" | "grouped") {
  const day = mode === "grouped";
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .select({ d: D, readAt: N.readAt })
      .from(D)
      .leftJoin(N, eq(N.id, D.notificationId))
      .where(
        and(
          eq(D.channel, "push"),
          eq(D.status, "en_attente"),
          eq(D.attempts, 0),
          lte(D.nextAttemptAt, day ? new Date(now.getTime() + GROUP_WAIT_MS) : now),
          sql`${D.payload} ->> ${mode} = 'true'`,
        ),
      )
      .orderBy(asc(D.createdAt))
      .for("update", { of: D, skipLocked: true });
    const drop = (ids: string[], error: string) =>
      ids.length
        ? tx.update(D).set({ status: "desactive", error, payload: null, nextAttemptAt: null }).where(inArray(D.id, ids))
        : null;
    await drop(
      rows.filter((r) => r.readAt).map((r) => r.d.id),
      "Déjà lue dans ALTAIR avant l'envoi.",
    );
    // Avant le résumé : il reprend les titres.
    const permise = controleDesAlertes(tx as unknown as DB);
    const refused = new Set<string>();
    for (const { d, readAt } of rows) if (!readAt && !(await permise(d))) refused.add(d.id);
    await drop([...refused], "Accès retiré avant l'envoi.");
    // Par appareil ET par personne : une tablette passée à un collègue ne lui résume pas les alertes du précédent (C16-349).
    const byDevice = new Map<string, (typeof D.$inferSelect)[]>();
    for (const { d, readAt } of rows) {
      if (readAt || refused.has(d.id) || !d.pushSubscriptionId) continue;
      const key = `${d.pushSubscriptionId} ${d.userId}`;
      byDevice.set(key, [...(byDevice.get(key) ?? []), d]);
    }
    for (const list of byDevice.values()) {
      if (list.length <= (day ? GROUP_OVER : NIGHT_SUMMARY_OVER)) continue;
      if (!list.some((d) => d.nextAttemptAt! <= now)) continue;
      const s = nightSummary(
        list.map((d) => ({ title: privatePushTitle(d.payload?.kind, d.title), href: d.payload?.href ?? null })),
        day ? "rappels à voir" : undefined,
      );
      // La ligne gardée porte le sujet le plus important : un résumé où tout est « discret » reste sans bruit.
      const keep = list.find((d) => pushLevel(d.category, d.payload?.kind) !== "discret") ?? list[0]!;
      await tx
        .update(D)
        .set({
          title: s.title,
          payload: { body: s.body, href: s.href, kind: day ? "resume_rappels" : "resume_nuit" },
          notificationId: null,
          nextAttemptAt: now,
        })
        .where(eq(D.id, keep.id));
      await drop(
        list.filter((d) => d !== keep).map((d) => d.id),
        day ? "Réunie avec les autres rappels du jour." : "Regroupée dans le résumé du matin.",
      );
    }
  });
}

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
    await moveWaitingPush(dbx);
    await groupPush(dbx, now, "night");
    await groupPush(dbx, now, "grouped");
    // Clés VAPID : seulement pour le Web Push (navigateurs) ; les applications des stores ont leurs propres clés (v0.414).
    const keys = await pushKeys(dbx);
    // Par paquets, 10 envois à la fois : l'un après l'autre, 200 envois dépassaient la réservation de 2 minutes, et la
    // passe suivante renvoyait les mêmes notifications (audit 360°, chantier 16).
    for (let round = 0; round < PUSH_ROUNDS; round++) {
      const lease = new Date(Date.now() + 2 * 60_000);
      const rows = await dbx.transaction(async (tx) => {
        const r = await tx
          .select({ d: D, s: S, readAt: N.readAt })
          .from(D)
          .leftJoin(S, eq(S.id, D.pushSubscriptionId))
          .leftJoin(N, eq(N.id, D.notificationId))
          .where(
            and(
              eq(D.channel, "push"),
              eq(D.status, "en_attente"),
              or(isNull(D.nextAttemptAt), lte(D.nextAttemptAt, now)),
            ),
          )
          .orderBy(asc(D.createdAt))
          .limit(PUSH_BATCH)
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
      const queue = [...rows];
      const worker = async () => {
        for (let x = queue.shift(); x; x = queue.shift()) {
          // Une ligne en erreur n'arrête pas les suivantes : elle est reprise à la fin de sa réservation.
          const out = await deliverOnePush(dbx, x.d, x.s, x.readAt, keys, now).catch((e) => {
            console.error("[notifications push]", e);
            return "plus_tard" as const;
          });
          if (out === "envoye") sent++;
          else if (out === "echec") failed++;
        }
      };
      await Promise.all(Array.from({ length: Math.min(PUSH_PARALLEL, rows.length) }, worker));
      if (rows.length < PUSH_BATCH) break;
    }
  } catch (e) {
    console.error("[notifications push]", e);
  }
  return { sent, failed };
}

/** Prochain nouvel essai prévu dans la demi-heure (échec passager), en millisecondes ; null : aucun. */
async function nextPushRetryMs(dbx: DB = defaultDb): Promise<number | null> {
  const [r] = await dbx
    .select({ at: sql<string | null>`min(${D.nextAttemptAt})` })
    .from(D)
    .where(and(eq(D.channel, "push"), eq(D.status, "en_attente"), gte(D.nextAttemptAt, new Date())));
  return soon(r?.at);
}

/** Délai jusqu'à cette heure si elle tombe dans la demi-heure. */
function soon(at: string | null | undefined): number | null {
  const ms = at ? new Date(at).getTime() - Date.now() : null;
  return ms !== null && ms < 35 * 60_000 ? Math.max(1000, ms + 1000) : null;
}

const g = globalThis as { __altairPushFlush?: () => void; __altairMailFlush?: Map<string, () => void> };

/**
 * Envoi des push juste après la transaction qui les a créés, sans attendre la passe du planificateur (15 minutes) ; un échec
 * passager est retenté à son heure (1, 5 puis 30 minutes). Hors isolation de la requête (ADR-180) : la file est commune à
 * toutes les organisations.
 */
export function schedulePushFlush() {
  if (process.env.ALTAIR_ENV === "test") return;
  g.__altairPushFlush ??= createFlusher({
    first: 2000,
    run: () => withoutTenant(() => deliverPendingPush()),
    next: () => withoutTenant(() => nextPushRetryMs()),
    onError: (e) => console.error("[notifications push]", e),
  });
  g.__altairPushFlush();
}

/** Prochain nouvel essai d'un e-mail de cette société dans la demi-heure, en millisecondes ; null : aucun. */
export async function nextMailRetryMs(organizationId: string, dbx: DB = defaultDb): Promise<number | null> {
  const E = schema.emailOutbox;
  const [r] = await dbx
    .select({ at: sql<string | null>`min(${E.nextAttemptAt})` })
    .from(E)
    .where(and(eq(E.organizationId, organizationId), eq(E.status, "en_attente"), gte(E.nextAttemptAt, new Date())));
  return soon(r?.at);
}

/** E-mails de notification envoyés juste après, comme les push : une alerte de température attendait jusqu'à 15 minutes. */
export function scheduleMailFlush(organizationId: string) {
  if (process.env.ALTAIR_ENV === "test") return;
  const all = (g.__altairMailFlush ??= new Map());
  let flush = all.get(organizationId);
  if (!flush) {
    flush = createFlusher({
      first: 3000,
      run: () =>
        withoutTenant(async () => {
          for (let i = 0; i < 10; i++) if ((await deliverOutbox(organizationId)).sent < 50) break;
        }),
      next: () => withoutTenant(() => nextMailRetryMs(organizationId)),
      onError: (e) => console.error("[notifications e-mail]", e),
    });
    all.set(organizationId, flush);
  }
  flush();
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
  n: { title: string; body?: string | null; href?: string | null; category?: string; kind?: string },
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
      payload: { body: cutText(n.body ?? "", TEMPLATE_LIMITS.push.body), href: n.href ?? null, kind: n.kind },
    });
  if (rows.length) schedulePushFlush();
  return rows.length;
}
