/**
 * « Vouliez-vous dire … ? » (audit 360°, chantier 08, tour 7) : quand une recherche ne trouve rien, chaque mot inconnu est
 * remplacé par le mot le plus proche parmi les noms que la personne a déjà le droit de voir (produits, fournisseurs, fiches
 * techniques, équipe). La proposition n'est faite que si elle trouve vraiment quelque chose. Lecture seule, aucune IA.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { closestWord } from "@/lib/search/suggest";
import { globalSearch } from "@/lib/services/core/search";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEmployees } from "@/lib/services/team/team-lecture";

/** Noms lus par famille : au-delà, la proposition reste possible mais sur une partie des noms. */
const NAMES_MAX = 3000;

export async function searchSuggestion(
  ctx: AccessContext,
  q: string,
  today: string,
  dbx: DB = defaultDb,
): Promise<string | null> {
  // Un numéro ou une adresse e-mail ne se devine pas.
  if (!/\p{L}{4}/u.test(q) || /[\d@]/.test(q)) return null;
  const { purchaseItems: P, suppliers: S, recipes: R } = schema;
  const org = ctx.organizationId;
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const names = await Promise.all([
    can("stock.view")
      ? dbx
          .select({ name: P.name })
          .from(P)
          .where(and(eq(P.organizationId, org), isNull(P.archivedAt)))
          .limit(NAMES_MAX)
      : [],
    can("purchases.view") ? dbx.select({ name: S.name }).from(S).where(eq(S.organizationId, org)).limit(NAMES_MAX) : [],
    can("recipes.view")
      ? dbx
          .select({ name: R.name })
          .from(R)
          .where(and(eq(R.organizationId, org), isNull(R.archivedAt)))
          .limit(NAMES_MAX)
      : [],
    can("team.view")
      ? listEmployees(ctx, await resolveEstablishmentScope(ctx, "all", dbx), { status: "tous" }, dbx).then((r) =>
          r.map((x) => ({ name: `${x.employee.firstName} ${x.employee.lastName || x.employee.birthName}` })),
        )
      : [],
  ]);
  const words = [...new Set(names.flat().flatMap((n) => n.name.toLocaleLowerCase("fr-FR").match(/\p{L}{3,}/gu) ?? []))];
  const typed = q.split(/\s+/);
  const fixed = typed.map((w) => closestWord(w, words) ?? w).join(" ");
  if (fixed === q) return null;
  const { groups } = await globalSearch(ctx, fixed, today, dbx);
  return groups.length ? fixed : null;
}
