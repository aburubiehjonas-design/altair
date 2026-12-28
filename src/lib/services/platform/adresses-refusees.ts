import { and, eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";

/**
 * Adresses de comptes que la messagerie a refusées pour de bon, avec la date du dernier refus (C14-285). ALTAIR annonçait
 * « lien envoyé » à qui appelait, sans jamais dire que l'e-mail était revenu. Un e-mail arrivé depuis efface le refus ; celui
 * de la dernière heure n'est pas une preuve, l'avis de non-remise met quelques minutes à revenir. Appelé après
 * `assertPlatformAdmin` : l'adresse seule est lue, jamais le contenu.
 */
export const adressesRefusees = (dbx: DB): Promise<Map<string, Date>> =>
  withoutTenant(async () => {
    const O = schema.emailOutbox,
      U = schema.users;
    const rows = await dbx
      .select({ to: sql<string>`lower(${O.toEmail})`, at: sql<string>`max(${O.createdAt})` })
      .from(O)
      .where(
        and(
          eq(O.status, "echec"),
          eq(O.lastError, ADDRESS_REFUSED),
          sql`exists (select 1 from ${U} where lower(${U.email}) = lower(${O.toEmail}) and ${U.disabledAt} is null)`,
          sql`not exists (select 1 from ${O} later where later.status = 'envoye' and lower(later.to_email) = lower(${O.toEmail})
            and later.created_at > ${O.createdAt} and later.sent_at < now() - interval '1 hour')`,
        ),
      )
      .groupBy(sql`lower(${O.toEmail})`);
    return new Map(rows.map((r) => [r.to, new Date(r.at)]));
  });
