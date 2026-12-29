/**
 * Photos encore attendues par une publication à venir (appli MARKETING, tour 29). Retirer une photo de « Mes photos » ne
 * l'enlève pas des publications déjà préparées : l'écran le dit avant, sinon la photo qu'on voulait faire disparaître paraît
 * quand même sur Instagram, Facebook, Google ou Xiaohongshu.
 */
import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";

/** Nombre de publications à venir qui utilisent chaque photo, dans les restaurants que la personne peut voir. */
export async function photosAwaited(ctx: AccessContext, mediaIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const out = new Map<string, number>();
  const ests = mediaIds.length ? (await listEstablishments(ctx, dbx)).map((r) => r.e.id) : [];
  if (!ests.length) return out;
  const wanted = new Set(mediaIds);
  const G = schema.googlePosts,
    S = schema.socialPosts,
    X = schema.xiaohongshuPosts;
  const list = sql`ARRAY[${sql.join(
    mediaIds.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`;
  const [social, google, xhs] = await Promise.all([
    dbx
      .select({ ids: S.mediaIds })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          inArray(S.establishmentId, ests),
          inArray(S.status, ["a_valider", "planifie"]),
          sql`${S.mediaIds} && ${list}`,
        ),
      ),
    dbx
      .select({ id: G.photoMediaId })
      .from(G)
      .where(
        and(
          eq(G.organizationId, ctx.organizationId),
          inArray(G.establishmentId, ests),
          // En échec avec un nouvel essai prévu : elle repart seule, avec la photo.
          or(inArray(G.status, ["brouillon", "planifie"]), and(eq(G.status, "echec"), isNotNull(G.nextAttemptAt))),
          inArray(G.photoMediaId, mediaIds),
        ),
      ),
    dbx
      .select({ ids: X.mediaIds })
      .from(X)
      .where(
        and(
          eq(X.organizationId, ctx.organizationId),
          inArray(X.establishmentId, ests),
          inArray(X.status, ["a_valider", "prete", "programmee"]),
          sql`${X.mediaIds} && ${list}`,
        ),
      ),
  ]);
  const used: string[][] = [...social.map((r) => r.ids), ...google.map((r) => [r.id!]), ...xhs.map((r) => r.ids)];
  for (const ids of used) for (const id of new Set(ids)) if (wanted.has(id)) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

/** Fin de la question posée avant de retirer une photo encore attendue ; vide sinon. */
export function awaitedPhotoWarning(n: number) {
  if (!n) return "";
  return n === 1
    ? " Attention : 1 publication à venir l'utilise et partira avec elle. Annulez-la si la photo ne doit plus paraître."
    : ` Attention : ${n} publications à venir l'utilisent et partiront avec elle. Annulez-les si la photo ne doit plus paraître.`;
}
