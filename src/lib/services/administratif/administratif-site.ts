/**
 * Administratif › Mon activité (audit 360°, chantier 06, tour 142) : le restaurant a-t-il le gaz, une hotte ? Sans ces réponses, un
 * bar ou une cuisine tout électrique voyait « Installations de gaz : jamais noté » pour toujours (C06-342). La réponse s'écrit
 * dans le journal, qui n'est jamais effacé, et la dernière écriture compte.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { parAffichage } from "@/lib/cache/par-affichage";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";

const G = schema.auditLog;
const ACTION = "establishment.site_answers";

export interface SiteAnswers {
  gas: boolean | null;
  hood: boolean | null;
}

/** Réponses en vigueur ; `null` : jamais répondu, ou réponse retirée. L'appelant a vérifié les droits et l'établissement. */
export const siteAnswers = (organizationId: string, establishmentId: string, dbx: DB): Promise<SiteAnswers> =>
  // Lues trois fois pour une seule page Sécurité (C10-143) ; dans une transaction ou une action, toujours relues.
  parAffichage(dbx, ["réponses du site", organizationId, establishmentId], () =>
    readSiteAnswers(organizationId, establishmentId, dbx),
  );

async function readSiteAnswers(organizationId: string, establishmentId: string, dbx: DB): Promise<SiteAnswers> {
  const rows = await dbx
    .select({
      gas: sql<boolean | null>`(${G.after}->>'gas')::boolean`,
      hood: sql<boolean | null>`(${G.after}->>'hood')::boolean`,
    })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.entityType, "establishment"),
        eq(G.entityId, establishmentId),
        eq(G.action, ACTION),
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  return rows.at(-1) ?? { gas: null, hood: null };
}

/** Écrit les réponses changées ; une réponse absente garde celle d'un collègue. L'appelant a vérifié les droits. */
export async function saveSiteAnswers(
  ctx: AccessContext,
  establishmentId: string,
  input: Partial<SiteAnswers>,
  dbx: DB,
): Promise<void> {
  if (input.gas === undefined && input.hood === undefined) return;
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `activite-lieux:${establishmentId}`);
    const before = await siteAnswers(ctx.organizationId, establishmentId, tx);
    const after = {
      gas: input.gas === undefined ? before.gas : input.gas,
      hood: input.hood === undefined ? before.hood : input.hood,
    };
    if (after.gas === before.gas && after.hood === before.hood) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ACTION,
      entityType: "establishment",
      entityId: establishmentId,
      establishmentId,
      before,
      after,
    });
  });
}

/** Contrôles du registre sans objet : pas de gaz, pas de hotte. */
export const siteTopicsOff = (a: SiteAnswers): string[] => [
  ...(a.gas === false ? ["gaz"] : []),
  ...(a.hood === false ? ["hotte"] : []),
];
