/**
 * Rappels de la semaine d'un restaurant (sécurité, pannes et entretien, accident à déclarer), reconnus par une clé et non par leur
 * titre (C16-320, C16-321). Le titre porte le nom du restaurant : deux restaurants du même nom se prenaient leurs rappels, et un
 * nom corrigé faisait repartir celui de la semaine en laissant l'ancien « non lu ».
 */
import { and, desc, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

const D = schema.notificationDeliveries;

export type SujetDeRappel = "securite" | "accident" | "entretien";
export const cleDeRappel = (sujet: SujetDeRappel, establishmentId: string) => `${sujet}:${establishmentId}`;

/** Clé du rappel qui a posé cette ligne dans la cloche ; vide pour une autre alerte, ou envoyée avant que la clé existe. */
export const rappelDe = (notificationId: SQL): SQL => sql`(select r.payload ->> 'rappel' from ${D} r
  where r.notification_id = ${notificationId} and r.channel = 'in_app' limit 1)`;

/** Dernier envoi de ce rappel depuis `since`. Lu dans l'historique : une alerte supprimée de la cloche a bien été envoyée. */
export async function rappelEnvoye(
  dbx: DB,
  organizationId: string,
  r: { rappel: string; title: string; category: string; since: Date },
): Promise<Date | undefined> {
  const cle = sql`${D.payload} ->> 'rappel'`;
  const [last] = await dbx
    .select({ at: D.createdAt })
    .from(D)
    .where(
      and(
        eq(D.organizationId, organizationId),
        eq(D.category, r.category),
        eq(D.channel, "in_app"),
        gt(D.createdAt, r.since),
        or(sql`${cle} = ${r.rappel}`, and(isNull(cle), eq(D.title, r.title))),
      ),
    )
    .orderBy(desc(D.createdAt))
    .limit(1);
  return last?.at;
}

/** Ce rappel non lu est-il celui-ci ? */
export const estCeRappel = (w: { rappel: string | null; title: string }, r: { rappel: string; title: string }) =>
  w.rappel ? w.rappel === r.rappel : w.title === r.title;

/** Restaurants dont un rappel de ce sujet reste non lu : à relire même quand plus rien n'y est suivi. */
export const restaurantsRappeles = (waiting: readonly { rappel: string | null }[], sujet: SujetDeRappel): string[] => [
  ...new Set(waiting.flatMap((w) => (w.rappel?.startsWith(`${sujet}:`) ? [w.rappel.slice(sujet.length + 1)] : []))),
];
