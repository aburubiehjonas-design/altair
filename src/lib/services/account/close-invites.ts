import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Annule pour de bon les liens envoyés à ce compte : accès retiré, ou mot de passe fixé par le responsable (C07-066).
 * Un lien remplacé par un plus récent reste bon tant qu'un lien est ouvert (v0.530) : le marquer « utilisé » ne suffit
 * donc pas, une nouvelle invitation le rouvrirait. Sa date de fin est ramenée à maintenant, liens déjà remplacés compris.
 */
export async function closeInvites(tx: DB | Tx, userId: string, organizationId?: string) {
  const I = schema.accountInvites;
  await tx
    .update(I)
    .set({
      usedAt: sql`coalesce(${I.usedAt}, now())`,
      expiresAt: sql`least(${I.expiresAt}, now() - interval '1 second')`,
    })
    .where(
      and(
        eq(I.userId, userId),
        organizationId ? eq(I.organizationId, organizationId) : undefined,
        or(isNull(I.usedAt), gt(I.expiresAt, sql`now()`)),
      ),
    );
}
