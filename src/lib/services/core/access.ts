import { and, eq, isNull, sql, type Column, type SQL } from "drizzle-orm";
import { withoutTenant } from "@/lib/db/tenant";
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
 * Condition SQL : la société de cette ligne est ouverte (ni suspendue par la plateforme, ni arrêtée faute de
 * paiement, ni supprimée). À poser sur tout ce
 * qui travaille sans membre connecté : lien public qui enregistre une demande, tâche automatique qui lit un compte relié.
 */
export function organisationOuverte(organizationId: Column): SQL {
  const O = schema.organizations;
  return sql`EXISTS (SELECT 1 FROM ${O} WHERE ${O.id} = ${organizationId} AND ${O.suspendedAt} IS NULL AND ${O.serviceStoppedAt} IS NULL AND ${O.deletedAt} IS NULL)`;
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
      .orderBy(schema.organizations.name),
  );
}
