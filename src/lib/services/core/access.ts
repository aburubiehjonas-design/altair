import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, eq, isNull, sql, type Column, type SQL } from "drizzle-orm";
import { PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { withoutTenant } from "@/lib/db/tenant";
import { anyUuid } from "@/lib/db/uuid-list";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { memberSubject, type AccessContext } from "@/lib/auth/permissions";

/**
 * Construit le contexte d'accès d'un utilisateur dans une organisation, ou null s'il n'en est pas membre
 * ou si l'organisation est suspendue par la plateforme (plus aucun accès, même avec une session déjà ouverte).
 */
export async function loadAccessContext(
  userId: string,
  organizationId: string,
  dbx: DB = defaultDb,
): Promise<AccessContext | null> {
  const [row] = await dbx
    .select({ m: schema.memberships })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(
      and(
        eq(schema.memberships.userId, userId),
        eq(schema.memberships.organizationId, organizationId),
        isNull(schema.organizations.suspendedAt),
      ),
    )
    .limit(1);
  const m = row?.m;
  if (!m) return null;
  let establishmentIds: string[] | null = null;
  if (!m.allEstablishments) {
    const rows = await dbx
      .select({ id: schema.membershipEstablishments.establishmentId })
      .from(schema.membershipEstablishments)
      .where(eq(schema.membershipEstablishments.membershipId, m.id));
    establishmentIds = rows.map((r) => r.id);
  }
  const subject = memberSubject(m);
  return { userId, organizationId, role: subject.role, permissions: subject.permissions, establishmentIds };
}

/**
 * Mêmes contextes que `loadAccessContext` pour plusieurs comptes d'une seule organisation, en deux requêtes. Un compte
 * qui n'est pas membre, ou une organisation suspendue, n'a pas d'entrée.
 */
export async function loadAccessContexts(
  userIds: readonly string[],
  organizationId: string,
  dbx: DB = defaultDb,
): Promise<Map<string, AccessContext>> {
  const out = new Map<string, AccessContext>();
  if (!userIds.length) return out;
  const M = schema.memberships,
    E = schema.membershipEstablishments;
  const rows = await dbx
    .select({ m: M })
    .from(M)
    .innerJoin(schema.organizations, eq(schema.organizations.id, M.organizationId))
    .where(
      and(anyUuid(M.userId, userIds), eq(M.organizationId, organizationId), isNull(schema.organizations.suspendedAt)),
    );
  const limited = rows.filter((r) => !r.m.allEstablishments).map((r) => r.m.id);
  const sites = new Map<string, string[]>(limited.map((id) => [id, []]));
  if (limited.length)
    for (const r of await dbx
      .select({ membershipId: E.membershipId, id: E.establishmentId })
      .from(E)
      .where(anyUuid(E.membershipId, limited)))
      sites.get(r.membershipId)!.push(r.id);
  for (const { m } of rows) {
    const { role, permissions } = memberSubject(m);
    const establishmentIds = sites.get(m.id) ?? null;
    out.set(m.userId, { userId: m.userId, organizationId, role, permissions, establishmentIds });
  }
  return out;
}

/**
 * Condition SQL : la société de cette ligne est ouverte (ni suspendue par la plateforme, ni arrêtée faute de
 * paiement, ni supprimée). À poser sur tout ce
 * qui travaille sans membre connecté : lien public qui enregistre une demande, tâche automatique qui lit un compte relié.
 * La table est renommée dans la condition : avec `organizations.id`, elle se comparait à elle-même et laissait tout passer.
 */
export function organisationOuverte(organizationId: Column): SQL {
  const O = schema.organizations;
  return sql`EXISTS (SELECT 1 FROM ${O} soc WHERE soc.id = ${organizationId} AND soc.suspended_at IS NULL AND soc.service_stopped_at IS NULL AND soc.deleted_at IS NULL)`;
}

/**
 * Comme `organisationOuverte`, et le module est pris par cette société (C07-182). À poser sur ce qui part tout seul vers
 * l'extérieur (publication, e-mail à un fournisseur) : module masqué, personne ne pourrait voir, corriger ni arrêter
 * l'envoi. Même règle que `normalizePacks` : aucun module reconnu vaut tous les modules.
 */
export function moduleOuvert(organizationId: Column, pack: PackCode): SQL {
  const O = schema.organizations;
  const connus = sql.join(
    PACK_CODES.map((c) => sql`${c}::text`),
    sql`, `,
  );
  return sql`(${organisationOuverte(organizationId)} AND EXISTS (SELECT 1 FROM ${O} md WHERE md.id = ${organizationId} AND (jsonb_exists(md.module_packs, ${pack}) OR NOT coalesce(jsonb_exists_any(md.module_packs, ARRAY[${connus}]), false))))`;
}

/**
 * Comme `organisationOuverte`, mais une société dont l'accès est arrêté faute d'abonnement compte encore : ses membres s'y
 * connectent pour s'abonner, reprendre leurs données ou changer de mot de passe. À réserver à la sécurité du compte (C16-158).
 */
export function comptesActifs(organizationId: Column): SQL {
  const O = schema.organizations;
  return sql`EXISTS (SELECT 1 FROM ${O} soc WHERE soc.id = ${organizationId} AND soc.suspended_at IS NULL AND soc.deleted_at IS NULL)`;
}

/**
 * Société par laquelle prévenir une personne de ce qui touche son propre compte : la plus ancienne où le service tourne,
 * sinon une société à l'accès arrêté. Null : plus aucune.
 */
export async function societeDuCompte(userId: string, dbx: Pick<DB, "select">): Promise<string | null> {
  const O = schema.organizations,
    M = schema.memberships;
  const [m] = await dbx
    .select({ org: M.organizationId })
    .from(M)
    .innerJoin(O, eq(O.id, M.organizationId))
    .where(and(eq(M.userId, userId), isNull(O.suspendedAt), isNull(O.deletedAt)))
    .orderBy(sql`${O.serviceStoppedAt} is not null`, asc(M.createdAt))
    .limit(1);
  return m?.org ?? null;
}

/** Organisations accessibles au compte (les organisations suspendues n'y figurent pas). */
export async function listUserOrganizations(userId: string, dbx: DB = defaultDb) {
  // Sans isolation : ses propres sociétés, même quand la requête est déjà liée à l'une d'elles ou à un client (RLS, 0291).
  return withoutTenant(() =>
    dbx
      .select({
        id: schema.organizations.id,
        name: schema.organizations.name,
        isDemo: schema.organizations.isDemo,
        isTest: schema.organizations.isTest,
        role: schema.memberships.role,
      })
      .from(schema.memberships)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
      .where(and(eq(schema.memberships.userId, userId), isNull(schema.organizations.suspendedAt)))
      .orderBy(schema.organizations.name)
      .then((l) => rangerParNom(l, (x) => x.name)),
  );
}
