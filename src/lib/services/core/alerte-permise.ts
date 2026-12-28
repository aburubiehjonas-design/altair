/**
 * Droits retirés après l'alerte. Gardée avant son envoi (nuit, rappels réunis, nouvel essai), elle ne part que si la personne
 * tient encore un droit de son sujet et entre encore dans le restaurant nommé par son lien (C13-156). Déjà dans la cloche, elle
 * n'y est plus montrée ni comptée (C16-265) : un ancien responsable y relisait les demandes d'acompte de ses collègues. Rien
 * n'est effacé, elle revient si le droit est rendu. De même pour un module masqué par le restaurant (C16-334).
 */
import { and, eq, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";

import { parAffichage } from "@/lib/cache/par-affichage";
import { type ModuleView, moduleVisible, normalizePacks, viewOf } from "@/lib/modules/packs";
import { CATEGORIES, type Category, categoryOf } from "@/lib/notify/catalog";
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

/**
 * Sujet d'un module que le restaurant a masqué : rien n'en part, et ce qui attendait n'a plus de page à ouvrir. Sauf les
 * réservations : un client peut annuler une table déjà prise après la fermeture du module.
 */
export const sujetMasque = (c: Pick<Category, "code" | "modules">, view: ModuleView): boolean =>
  !!c.modules?.length && c.code !== "reservations" && !c.modules.some((m) => moduleVisible(m, view));

/** Modules ouverts de la société, lus une fois par affichage (même mémoire que `getModulePacks`). */
async function vueDe(organizationId: string, dbx: DB): Promise<ModuleView> {
  const packs = await parAffichage(dbx, ["packs", organizationId], async () => {
    const [o] = await dbx
      .select({ p: schema.organizations.modulePacks })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    return normalizePacks(o?.p);
  });
  return viewOf({ modulePacks: packs });
}

/** Condition sur `notifications` : celles que la personne peut encore lire, avec ses droits, ses restaurants et ses modules. */
export async function alertesLisibles(ctx: AccessContext, dbx: DB): Promise<SQL | undefined> {
  const N = schema.notifications;
  const view = await vueDe(ctx.organizationId, dbx);
  const fermes = CATEGORIES.filter(
    (c) => sujetMasque(c, view) || (c.needs?.length && !c.needs.some((p) => hasPermission(ctx, p))),
  ).flatMap((c) => [c.code, ...c.kinds]);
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
  const vues = new Map<string, Promise<ModuleView>>();
  return async (a: AlerteGardee): Promise<boolean> => {
    if (!vues.has(a.organizationId)) vues.set(a.organizationId, vueDe(a.organizationId, dbx));
    if (sujetMasque(categoryOf(a.category), await vues.get(a.organizationId)!)) return false;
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
