/**
 * Mots-clés des réponses aux avis (v0.287) : ceux de la règle de la note s'ils sont renseignés, sinon ceux de la fiche
 * Référencement de l'établissement, sinon des mots-clés locaux proposés à partir de la ville et de la cuisine
 * (« restaurant Paris », « brasserie Paris »). Les réponses positives en reprennent deux, sans intervention.
 * Lecture seule, filtrée par organisation : l'appelant a déjà vérifié les droits.
 */
import { allFor } from "@/lib/db/concurrency";
import { and, eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { Tx } from "@/lib/services/marketing/google-connection";
import { findForbiddenWords, KEYWORD_MAX_LEN, KEYWORDS_MAX } from "@/lib/reputation/rules";
import { suggestKeywords } from "@/lib/seo/rules";

export async function replyKeywords(
  organizationId: string,
  establishmentId: string,
  levelKeywords: readonly string[] | undefined,
  forbidden: readonly string[],
  dbx: DB | Tx,
): Promise<string[]> {
  if (levelKeywords?.length) return [...levelKeywords];
  const sp = schema.seoProfiles,
    E = schema.establishments;
  const [[p], [e]] = await allFor(dbx, [
    () =>
      dbx
        .select({ keywords: sp.keywords, cuisines: sp.cuisines })
        .from(sp)
        .where(and(eq(sp.organizationId, organizationId), eq(sp.establishmentId, establishmentId))),
    () =>
      dbx
        .select({ city: E.city })
        .from(E)
        .where(and(eq(E.organizationId, organizationId), eq(E.id, establishmentId))),
  ]);
  const base = p?.keywords?.length
    ? p.keywords
    : suggestKeywords(e?.city ?? null, p?.cuisines ?? []).filter((k) => !/ouvert dimanche|groupe|où manger/.test(k));
  return base
    .map((k) => k.trim())
    .filter(
      (k) => k && k.length <= KEYWORD_MAX_LEN && !/[{}<>]/.test(k) && !findForbiddenWords(k, [...forbidden]).length,
    )
    .slice(0, KEYWORDS_MAX);
}
