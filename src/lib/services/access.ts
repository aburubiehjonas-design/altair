import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { AccessContext, Role } from "@/lib/auth/permissions";

/** Construit le contexte d'accès d'un utilisateur dans une organisation, ou null s'il n'en est pas membre. */
export async function loadAccessContext(userId: string, organizationId: string, dbx: DB = defaultDb): Promise<AccessContext | null> {
  const [m] = await dbx.select().from(schema.memberships)
    .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, organizationId))).limit(1);
  if (!m) return null;
  let establishmentIds: string[] | null = null;
  if (!m.allEstablishments) {
    const rows = await dbx.select({ id: schema.membershipEstablishments.establishmentId }).from(schema.membershipEstablishments)
      .where(eq(schema.membershipEstablishments.membershipId, m.id));
    establishmentIds = rows.map((r) => r.id);
  }
  return { userId, organizationId, role: m.role as Role, establishmentIds };
}

export async function listUserOrganizations(userId: string, dbx: DB = defaultDb) {
  return dbx.select({ id: schema.organizations.id, name: schema.organizations.name, isDemo: schema.organizations.isDemo, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
    .where(eq(schema.memberships.userId, userId))
    .orderBy(schema.organizations.name);
}
