/**
 * Dernier téléphone injoignable (audit 360°, chantier 16, C16-345) : application désinstallée ou navigateur vidé, l'alerte en
 * route n'arrivait nulle part et rien ne disait que les suivantes se perdraient aussi. Elle part par e-mail, une seule fois, et
 * dit comment relier de nouveau le téléphone.
 */
import { and, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { privatePushTitle } from "@/lib/notify/private-push";
import { untilMorning } from "@/lib/notify/priority";
import { textForMember } from "@/lib/services/core/company-mail";
import { enqueueMail, teamMailConfig } from "@/lib/services/core/mail";
import { D, P, S, type Tx } from "@/lib/services/core/notification-commun";

const KIND = "telephone_perdu";
/** Un téléphone relié puis perdu de nouveau dans la semaine : la personne sait déjà. */
const AGAIN_MS = 7 * 86_400_000;
/** Envois d'une même alerte vers plusieurs appareils : écrits ensemble. */
const SAME_ALERT_MS = 60_000;

/** À appeler une fois l'appareil retiré. `d` : l'envoi qui vient d'échouer, avec son texte. Vrai si l'e-mail est en file. */
export async function forwardLostPush(
  d: typeof D.$inferSelect,
  device: string,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<boolean> {
  const { userId, organizationId, payload } = d;
  if (!userId || !payload || payload.kind === "test") return false;
  return dbx.transaction(async (tx) => {
    // Deux appareils perdus au même instant : un seul e-mail.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${KIND} ${organizationId} ${userId}`}))`);
    const M = schema.memberships,
      U = schema.users,
      O = schema.emailOutbox;
    // Une tablette du restaurant n'est pas membre : elle n'a pas d'adresse.
    const [u] = await tx
      .select({ email: U.email, name: U.displayName })
      .from(U)
      .innerJoin(M, and(eq(M.userId, U.id), eq(M.organizationId, organizationId)))
      .where(and(eq(U.id, userId), isNull(U.disabledAt)));
    if (!u) return false;
    if (await tx.$count(S, and(eq(S.organizationId, organizationId), eq(S.userId, userId)))) return false;
    // E-mail décoché pour ce sujet : la personne n'en veut pas.
    const off = and(eq(P.organizationId, organizationId), eq(P.userId, userId), eq(P.category, d.category));
    if (await tx.$count(P, and(off, eq(P.channel, "email"), eq(P.enabled, false)))) return false;
    // Déjà reçue autrement : par e-mail, ou sur un autre appareil retiré depuis.
    const arrived = await tx.$count(
      D,
      and(
        eq(D.organizationId, organizationId),
        eq(D.userId, userId),
        eq(D.title, d.title),
        ne(D.id, d.id),
        inArray(D.channel, ["push", "email"]),
        inArray(D.status, ["en_attente", "envoye"]),
        sql`abs(extract(epoch from ${D.createdAt} - (select x.created_at from ${D} x where x.id = ${d.id}))) * 1000 < ${SAME_ALERT_MS}`,
      ),
    );
    if (arrived) return false;
    const recent = and(eq(O.organizationId, organizationId), eq(O.kind, KIND), eq(O.toEmail, u.email.toLowerCase()));
    if (await tx.$count(O, and(recent, gte(O.createdAt, new Date(now.getTime() - AGAIN_MS))))) return false;
    const cfg = await teamMailConfig(organizationId, tx);
    if (!cfg) return false;
    const first = u.name.trim().split(/\s+/)[0] ?? "";
    const text = `Bonjour${first ? ` ${first}` : ""},\n\nVos alertes ALTAIR n'arrivent plus sur votre appareil (${device}). Celle-ci s'est perdue : ${privatePushTitle(payload.kind, d.title)}\n\n${cfg.appUrl}${payload.href ?? "/notifications"}\n\nPour les recevoir de nouveau, ouvrez cette page sur cet appareil :\n${cfg.appUrl}/notifications/preferences\n\n${cfg.senderName}`;
    return enqueueMail(
      tx,
      organizationId,
      {
        kind: KIND,
        to: u.email,
        subject: "Vos alertes ALTAIR n'arrivent plus sur votre appareil",
        text: await textForMember(tx, organizationId, { to: u.email, text, appUrl: cfg.appUrl }),
        notBefore: untilMorning(KIND, now),
      },
      cfg,
    );
  });
}

/** Même alerte déjà destinée à cet appareil. */
const alreadyThere = sql`exists (
        select 1 from ${D} x where x.push_subscription_id = n.id and x.title = d.title
          and abs(extract(epoch from x.created_at - d.created_at)) * 1000 < ${SAME_ALERT_MS}
      )`;

/** Appareil relié par la personne depuis l'alerte (le plus récent) : lui seul n'a pas pu la recevoir. */
const newerDevice = sql`lateral (
        select k.id from ${S} k
        where k.organization_id = d.organization_id and k.user_id = d.user_id and k.created_at > d.created_at
        order by k.created_at desc limit 1
      )`;

/**
 * Alerte gardée pour le matin ou pour un nouvel essai, dont l'appareil a changé entre-temps (C16-348) : navigateur qui a
 * renouvelé son abonnement, nouveau téléphone, appareil passé à un collègue. Elle suit la personne sur l'appareil relié depuis.
 */
export async function moveWaitingPush(dbx: DB | Tx): Promise<void> {
  await dbx.execute(sql`
    update ${D} t set push_subscription_id = c.sub
    from (
      select distinct on (d.organization_id, d.user_id, d.title, d.notification_id) d.id, n.id as sub
      from ${D} d
      left join ${S} s on s.id = d.push_subscription_id
      cross join ${newerDevice} n
      where d.channel = 'push' and d.status = 'en_attente' and d.payload is not null
        and d.payload ->> 'kind' is distinct from 'test'
        and (s.id is null or s.user_id <> d.user_id)
        and not ${alreadyThere}
      order by d.organization_id, d.user_id, d.title, d.notification_id, d.created_at
    ) c
    where t.id = c.id`);
}

/** Appareil refusé pour de bon alors que la personne en a relié un autre depuis l'alerte : une copie y part. Vrai si en file. */
export async function resendToNewerDevice(
  d: typeof D.$inferSelect,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<boolean> {
  if (!d.userId || !d.payload || d.payload.kind === "test") return false;
  const sent = await dbx.execute(sql`
    insert into ${D} (organization_id, user_id, category, channel, status, title, payload, notification_id, push_subscription_id, provider, next_attempt_at, created_at)
    select d.organization_id, d.user_id, d.category, 'push', 'en_attente', d.title, ${JSON.stringify(d.payload)}::jsonb, d.notification_id, n.id, d.provider, ${now.toISOString()}::timestamptz, d.created_at
    from ${D} d
    cross join ${newerDevice} n
    where d.id = ${d.id} and not ${alreadyThere}
    returning 1`);
  return (sent.rowCount ?? 0) > 0;
}
