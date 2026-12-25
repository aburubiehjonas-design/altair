/**
 * E-mails partis de la boîte d'ALTAIR et jamais remis (C16-142) : l'avis de non-remise est relu à chaque passe du planificateur
 * et l'e-mail passe en échec. Les écrans qui lisent la file le disent alors seuls : commande à transmettre autrement, adresse à
 * corriger dans « Mes notifications ». La boîte Gmail d'un restaurant n'est jamais lue : ses avis arrivent chez lui.
 */
import { and, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import type { fetchBounceSources } from "@/lib/mail/imap-inbox";
import { readBounce } from "@/lib/mail/retours";
import { platformInboxBox } from "@/lib/services/core/mail";
import { dispatchNotification } from "@/lib/services/core/notification-center";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const LOOKBACK_MS = 3 * 86_400_000;
/** Horloges de Gmail et du serveur : l'avis peut porter la seconde d'avant l'envoi. */
const SKEW_MS = 60_000;

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const runBounces = (now = new Date(), fetcher?: typeof fetchBounceSources, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    const O = schema.emailOutbox;
    const since = new Date(now.getTime() - LOOKBACK_MS);
    const [any] = await dbx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.status, "envoye"), gt(O.sentAt, since)))
      .limit(1);
    const box = any ? await platformInboxBox() : null;
    if (!box) return 0;
    const fetch = fetcher ?? (await import("@/lib/mail/imap-inbox")).fetchBounceSources;
    let refused = 0;
    for (const { source, date } of await fetch(box, since)) {
      const b = readBounce(source);
      if (!b) continue;
      refused += await dbx.transaction(async (tx) => {
        const [mail] = await tx
          .update(O)
          .set({ status: "echec", lastError: b.reason })
          // Renvoyé depuis à la main : l'ancien avis ne parle pas du nouvel envoi.
          .where(and(eq(O.id, b.mailId), eq(O.status, "envoye"), lte(O.sentAt, new Date(date.getTime() + SKEW_MS))))
          .returning({ org: O.organizationId, kind: O.kind, to: O.toEmail });
        if (mail?.kind === "invitation") await tellInviter(tx, mail, b.reason);
        return mail ? 1 : 0;
      });
    }
    return refused;
  });

/** Personne ne regarde la file d'envoi : celui qui a invité attendait une réponse qui ne viendrait jamais. Lui seul est prévenu. */
async function tellInviter(tx: Tx, mail: { org: string; to: string }, reason: string) {
  const I = schema.accountInvites,
    U = schema.users,
    E = schema.employees;
  const [invite] = await tx
    .select({ by: I.createdBy, userId: U.id, name: U.displayName, employee: E.id })
    .from(I)
    .innerJoin(U, eq(U.id, I.userId))
    .leftJoin(E, and(eq(E.userId, U.id), eq(E.organizationId, mail.org), isNull(E.archivedAt)))
    .where(
      and(
        eq(I.organizationId, mail.org),
        eq(I.purpose, "invite"),
        isNull(I.usedAt),
        sql`lower(${U.email}) = ${mail.to.toLowerCase()}`,
      ),
    )
    .orderBy(desc(I.createdAt))
    .limit(1);
  if (!invite || invite.by === invite.userId) return;
  await dispatchNotification(tx, mail.org, [invite.by], {
    category: "systeme",
    kind: "invitation_non_remise",
    title: `Invitation non remise à ${invite.name}`,
    // L'adresse en tête : elle sert à reconnaître l'invitation une fois l'adresse corrigée (notification-settle.ts).
    body: `${mail.to.toLowerCase()} : ${reason} Vérifiez l'adresse, puis renvoyez l'invitation.`,
    href: invite.employee ? `/equipe/${invite.employee}` : "/administration/membres",
  });
}
