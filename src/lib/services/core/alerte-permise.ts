/**
 * Droits retirés après l'alerte. Gardée avant son envoi (nuit, rappels réunis, nouvel essai), elle ne part que si la personne
 * tient encore un droit de son sujet et entre encore dans le restaurant nommé par son lien (C13-156). Déjà dans la cloche, elle
 * n'y est plus montrée ni comptée (C16-265) : un ancien responsable y relisait les demandes d'acompte de ses collègues. Rien
 * n'est effacé, elle revient si le droit est rendu.
 */
import { and, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";

import { CATEGORIES, categoryOf } from "@/lib/notify/catalog";
import { loadAccessContext } from "@/lib/services/core/access";
import { isUuid } from "@/lib/services/core/scope";

export interface AlerteGardee {
  organizationId: string;
  userId: string | null;
  category: string;
  payload: { href?: string | null } | null;
}

/** « Absences » ou « Planning » parlent au salarié comme à son responsable : seule la page visée les distingue. */
const PAGE_DE_L_EQUIPE = "^/(equipe|rh|planning|pointeuse)([/?#]|$)";
const DE_L_EQUIPE = new RegExp(PAGE_DE_L_EQUIPE);

/** Condition sur `notifications` : celles que la personne peut encore lire, avec ses droits et ses restaurants d'aujourd'hui. */
export function alertesLisibles(ctx: AccessContext): SQL | undefined {
  const N = schema.notifications;
  const fermes = CATEGORIES.filter((c) => c.needs?.length && !c.needs.some((p) => hasPermission(ctx, p))).flatMap(
    (c) => [c.code, ...c.kinds],
  );
  const lieu = sql`substring(${N.href} from '[?&]e=([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})')`;
  return and(
    fermes.length ? not(inArray(N.kind, fermes)) : undefined,
    hasPermission(ctx, "team.view") ? undefined : or(isNull(N.href), sql`${N.href} !~ ${PAGE_DE_L_EQUIPE}`),
    ctx.establishmentIds === null
      ? undefined
      : or(
          isNull(N.href),
          sql`${lieu} is null`,
          ctx.establishmentIds.length ? inArray(sql`lower(${lieu})`, [...ctx.establishmentIds]) : undefined,
        ),
  );
}

/** Un contrôle pour toute une passe : chaque accès n'est lu qu'une fois. */
export function controleDesAlertes(dbx: DB) {
  const lus = new Map<string, Promise<AccessContext | null>>();
  return async (a: AlerteGardee): Promise<boolean> => {
    if (!a.userId) return true;
    const cle = `${a.organizationId} ${a.userId}`;
    if (!lus.has(cle)) lus.set(cle, loadAccessContext(a.userId, a.organizationId, dbx));
    const ctx = await lus.get(cle)!;
    // Pas de membre : tablette du restaurant, ou accès retiré que l'envoi vérifie déjà.
    if (!ctx) return true;
    const { needs } = categoryOf(a.category);
    if (needs?.length && !needs.some((p) => hasPermission(ctx, p))) return false;
    if (DE_L_EQUIPE.test(a.payload?.href ?? "") && !hasPermission(ctx, "team.view")) return false;
    const est = new URLSearchParams(a.payload?.href?.split(/[?#]/)[1] ?? "").get("e");
    return !est || !isUuid(est) || canAccessEstablishment(ctx, est);
  };
}
