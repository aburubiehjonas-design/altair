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
import { D, P, S } from "@/lib/services/core/notification-commun";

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
