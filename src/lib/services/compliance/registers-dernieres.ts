/**
 * Lignes du registre qui comptent encore (audit 360°, chantier 06, tour 217) : pour chaque contrôle, la dernière et la dernière qui
 * porte un résultat. La lecture s'arrêtait aux 1 000 lignes les plus récentes, tous contrôles mêlés : le plus ancien en sortait,
 * et son rappel s'éteignait sans un mot. L'appelant a vérifié les droits.
 */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { isNamedTopic, TOPICS, type RegisterKind } from "@/lib/admin/registers";
import { schema, type DB } from "@/lib/db/pool";

const R = schema.registerEntries;
const NAMED = [...new Set(Object.values(TOPICS).flatMap((l) => l.map((t) => t.code)))].filter(isNamedTopic);

/** Identifiants, en sous-requête. « Autre contrôle » et travaux se suivent par leur nom, comme dans `topicKey`. */
export function lastLines(organizationId: string, establishmentId: string, kinds: readonly RegisterKind[], dbx: DB) {
  const key = sql`${R.kind}, ${R.topic}, case when ${inArray(R.topic, NAMED)} then ${R.title} end`;
  const newest = sql`${R.performedOn} desc, ${R.createdAt} desc`;
  const ranked = dbx
    .select({
      id: R.id,
      result: R.result,
      n: sql<number>`row_number() over (partition by ${key} order by ${newest})`.as("n"),
      r: sql<number>`row_number() over (partition by ${key}, ${R.result} is null order by ${newest})`.as("r"),
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        inArray(R.kind, [...kinds]),
        isNull(R.cancelledAt),
      ),
    )
    .as("ranked");
  return dbx
    .select({ id: ranked.id })
    .from(ranked)
    .where(or(eq(ranked.n, 1), and(eq(ranked.r, 1), sql`${ranked.result} is not null`)));
}
