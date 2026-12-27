/** Personnes qui viennent déjà de recevoir la même alerte : dans leur cloche, ou à la trace de l'envoi si elle est coupée. */
import { eq, and, inArray, isNull, sql, or, gte, ne } from "drizzle-orm";
import { type DB } from "@/lib/db/pool";
import { type Tx, type NotificationInput, N, D } from "@/lib/services/core/notification-commun";

/**
 * La même notification (même personne, même texte, même lien) n'est pas renvoyée dans ce délai. Jamais quand l'e-mail porte un
 * contenu à lui (horaires d'un planning) : deux textes identiques dans la cloche peuvent annoncer deux changements.
 */
export const REPEAT_MS = 10 * 60_000;

export async function dejaPrevenus(
  dbx: DB | Tx,
  organizationId: string,
  people: readonly { id: string }[],
  n: NotificationInput,
  {
    kind,
    title,
    body,
    href,
    mark,
    now,
  }: { kind: string; title: string; body: string; href: string | null; mark: string; now: Date },
): Promise<Set<string>> {
  const repeated = new Set(
    kind === "test" || n.sansDoublon || typeof n.email === "function"
      ? []
      : (
          await dbx
            .select({ userId: N.userId })
            .from(N)
            .where(
              and(
                eq(N.organizationId, organizationId),
                inArray(
                  N.userId,
                  people.map((p) => p.id),
                ),
                eq(N.kind, kind),
                eq(N.title, title),
                body ? eq(N.body, body) : isNull(N.body),
                href ? eq(N.href, href) : isNull(N.href),
                gte(N.createdAt, new Date(now.getTime() - REPEAT_MS)),
                or(isNull(N.readAt), ne(N.readAt, N.createdAt)),
              ),
            )
        ).map((r) => r.userId),
  );
  if (kind !== "test" && !n.sansDoublon && typeof n.email !== "function")
    for (const r of await dbx
      .select({ userId: D.userId })
      .from(D)
      .where(
        and(
          eq(D.organizationId, organizationId),
          inArray(
            D.userId,
            people.map((p) => p.id),
          ),
          eq(D.channel, "in_app"),
          eq(D.status, "desactive"),
          eq(D.title, title),
          gte(D.createdAt, new Date(now.getTime() - REPEAT_MS)),
          sql`${D.payload} ->> 'mark' = ${mark}`,
        ),
      ))
      if (r.userId) repeated.add(r.userId);
  return repeated;
}
