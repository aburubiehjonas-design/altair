/**
 * Envois qui attendent encore leur heure (nuit, rappels réunis, nouvel essai) et qui n'ont plus lieu d'être (C16-123, C16-124).
 *
 * Une alerte présente dans la cloche s'arrête quand elle est lue ou réglée. Une personne qui a coupé « Dans ALTAIR » et gardé
 * son téléphone n'a pas de ligne dans la cloche : rien n'arrêtait son envoi, et le téléphone sonnait à 7 h pour une demande
 * déjà traitée par un collègue.
 */
import { and, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const D = schema.notificationDeliveries,
  O = schema.emailOutbox;

/** Un e-mail n'est arrêté que bien avant son heure : plus près, l'envoi l'a peut-être déjà pris. */
const MAIL_MARGIN_MS = 10 * 60_000;

/** Arrête les push et e-mails en attente choisis par `which` (conditions sur `notification_deliveries` et `email_outbox`). */
export async function dropWaiting(
  dbx: DB | Tx,
  /** null : passe du planificateur, qui a déjà choisi ses lignes société par société. */
  organizationId: string | null,
  which: SQL | undefined,
  reason: string,
  now = new Date(),
): Promise<number> {
  const rows = await dbx
    .select({ id: D.id, mail: O.id })
    .from(D)
    .leftJoin(O, eq(O.id, D.emailOutboxId))
    .where(
      and(
        organizationId ? eq(D.organizationId, organizationId) : undefined,
        eq(D.status, "en_attente"),
        or(
          eq(D.channel, "push"),
          and(
            eq(D.channel, "email"),
            eq(O.status, "en_attente"),
            eq(O.attempts, 0),
            gt(O.nextAttemptAt, new Date(now.getTime() + MAIL_MARGIN_MS)),
          ),
        ),
        which,
      ),
    )
    .for("update", { of: D, skipLocked: true });
  if (!rows.length) return 0;
  await dbx
    .update(D)
    .set({ status: "desactive", error: reason, payload: null, nextAttemptAt: null })
    .where(
      inArray(
        D.id,
        rows.map((r) => r.id),
      ),
    );
  const mails = rows.flatMap((r) => (r.mail ? [r.mail] : []));
  if (mails.length) await dbx.delete(O).where(inArray(O.id, mails));
  return rows.length;
}

/** Envoi sans ligne dans la cloche : lui seul doit être arrêté ici, les autres suivent la leur. */
export const WITHOUT_NOTICE = and(isNull(D.notificationId), sql`${D.payload} ->> 'kind' is not null`)!;
