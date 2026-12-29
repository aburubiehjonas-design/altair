/**
 * Restaurant déménagé depuis une date (audit 360°, chantier 06, tour 193). Le journal ne garde pas les adresses en clair : le
 * déménagement y est noté au moment où la fiche change (`moveMark`). L'appelant de `movedSince` a vérifié les droits.
 */
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { aDemenage, type Lieu } from "@/lib/compliance/demenagement";
import { schema, type DB } from "@/lib/db/pool";
import { maskPersonalData } from "@/lib/services/core/audit";
import { todayParis } from "@/lib/web/scope";

/** À joindre à « après » quand la fiche d'un restaurant change d'adresse. */
export const moveMark = (before: Lieu, after: Lieu): { moved?: true } =>
  aDemenage(before, after) ? { moved: true } : {};

/** Jour du dernier changement de locaux, ou null. Revenu à l'adresse de départ : rien n'a changé. */
export async function movedSince(
  organizationId: string,
  establishmentId: string,
  since: Date | null,
  dbx: DB,
): Promise<string | null> {
  const G = schema.auditLog,
    E = schema.establishments;
  const rows = await dbx
    .select({ at: G.createdAt, before: sql<string | null>`${G.before}->>'addressLine'`, now: E.addressLine })
    .from(G)
    .innerJoin(E, and(eq(E.id, establishmentId), eq(E.organizationId, organizationId)))
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.entityType, "establishment"),
        eq(G.entityId, establishmentId),
        inArray(G.action, ["establishment.update", "employer.update"]),
        sql`${G.after}->>'moved' = 'true'`,
        since ? gt(G.createdAt, since) : undefined,
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  const first = rows[0];
  if (!first) return null;
  // Même empreinte que l'adresse d'aujourd'hui. Sans clé, toutes se ressemblent : on ne conclut rien.
  const now = (maskPersonalData("establishment", { addressLine: first.now }) as Lieu).addressLine;
  if (first.before?.includes("·") && first.before === now) return null;
  return todayParis(rows.at(-1)!.at);
}
