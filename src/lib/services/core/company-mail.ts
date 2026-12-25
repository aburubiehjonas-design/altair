import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { linksToCompany } from "@/lib/notify/company-link";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const M = schema.memberships;

/** Parmi ces comptes, ceux qui sont membres de plusieurs sociétés (visible même sous l'isolation d'une société, RLS 0291). */
export async function inSeveralCompanies(dbx: DB | Tx, userIds: readonly string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await dbx
    .select({ userId: M.userId })
    .from(M)
    .where(inArray(M.userId, [...userIds]))
    .groupBy(M.userId)
    .having(sql`count(*) > 1`);
  return new Set(rows.map((r) => r.userId));
}

/**
 * Texte d'un e-mail écrit hors du centre de notifications (rapport, analyse) : si l'adresse est celle d'un membre de
 * plusieurs sociétés, ses liens ouvrent celle de l'envoi. Jamais pour un lien public (signature, réservation).
 */
export async function textForMember(
  dbx: DB | Tx,
  organizationId: string,
  mail: { to: string; text: string; appUrl: string | null },
): Promise<string> {
  if (!mail.appUrl) return mail.text;
  const [u] = await dbx
    .select({ id: schema.users.id })
    .from(schema.users)
    .innerJoin(M, and(eq(M.userId, schema.users.id), eq(M.organizationId, organizationId)))
    .where(eq(sql`lower(${schema.users.email})`, mail.to.trim().toLowerCase()));
  if (!u || !(await inSeveralCompanies(dbx, [u.id])).size) return mail.text;
  return linksToCompany(mail.text, mail.appUrl, organizationId);
}
