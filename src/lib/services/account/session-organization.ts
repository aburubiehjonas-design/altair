import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { listUserOrganizations } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

/**
 * Changement de société d'une session (sélecteur sous le logo, retour de l'équipe ALTAIR sur sa propre société).
 * Le droit est relu en base : la personne doit être membre de la société choisie.
 */
export class SessionOrganizationError extends DomainError {}

async function assertMember(userId: string, organizationId: string, dbx: DB) {
  if (!(await listUserOrganizations(userId, dbx)).some((o) => o.id === organizationId)) {
    throw new SessionOrganizationError("Vous n'êtes pas membre de cette société.");
  }
}

export async function moveSessionToOrganization(
  p: { sessionId: string; userId: string; organizationId: string; source?: "assistance" },
  dbx: DB = defaultDb,
): Promise<void> {
  await assertMember(p.userId, p.organizationId, dbx);
  await dbx
    .update(schema.sessions)
    .set({ organizationId: p.organizationId })
    .where(and(eq(schema.sessions.id, p.sessionId), eq(schema.sessions.userId, p.userId)));
  await writeAudit(dbx, {
    organizationId: p.organizationId,
    userId: p.userId,
    action: "session.switch_organization",
    entityType: "organization",
    entityId: p.organizationId,
    source: p.source,
  });
}

/** Modules ouverts d'une société (rubrique d'arrivée après un changement), null si elle n'existe plus. */
export async function organizationModulePacks(organizationId: string, dbx: DB = defaultDb) {
  const [o] = await dbx
    .select({ packs: schema.organizations.modulePacks })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  return o ? o.packs : null;
}
