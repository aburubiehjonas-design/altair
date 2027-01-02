/**
 * Un compte relié ne peut plus servir tant qu'une personne ne l'a pas relié de nouveau : la connexion passe en erreur, les
 * personnes qui gèrent les connexions sont prévenues une seule fois et le journal le garde (C04-409).
 */
import { and, eq, ne, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { connectManagers } from "@/lib/services/marketing/google-connection";

const IC = schema.integrationConnections;

/** Vrai si c'est cet appel qui l'a arrêtée ; reliée de nouveau ou déjà arrêtée entre-temps, rien ne part. */
export async function arreterConnexion(
  dbx: DB,
  c: { id: string; organizationId: string; establishmentId: string | null; secretEnc: string | null },
  arret: {
    lastError: string;
    /** Sujet de notification, voir `notification-settle.ts` : l'alerte se règle quand la connexion remarche. */
    kind: string;
    title: string;
    body: string;
    href: string;
    action: string;
    nextSyncAt?: Date;
    /** Autres colonnes écrites avec l'arrêt. */
    lastSyncAt?: Date;
    /** Condition de plus : par exemple, le même compte publicitaire qu'au début de la lecture. */
    si?: SQL;
  },
): Promise<boolean> {
  return dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(IC)
      .set({
        status: "error",
        lastError: arret.lastError,
        ...(arret.nextSyncAt ? { nextSyncAt: arret.nextSyncAt } : {}),
        ...(arret.lastSyncAt ? { lastSyncAt: arret.lastSyncAt } : {}),
      })
      .where(and(connexionInchangee(c), ne(IC.status, "error"), arret.si))
      .returning({ id: IC.id });
    if (!done) return false;
    const [est] = c.establishmentId
      ? await tx
          .select({ name: schema.establishments.name })
          .from(schema.establishments)
          .where(eq(schema.establishments.id, c.establishmentId))
      : [];
    await notify(tx, c.organizationId, await connectManagers(tx, c.organizationId), {
      kind: arret.kind,
      establishmentId: c.establishmentId,
      title: arret.title,
      body: `${est ? `${est.name} : ` : ""}${arret.body}`,
      href: arret.href,
    });
    await writeAudit(tx, {
      organizationId: c.organizationId,
      userId: null,
      action: arret.action,
      entityType: "integration",
      entityId: c.establishmentId ?? c.id,
      establishmentId: c.establishmentId,
      after: { status: "error" },
    });
    return true;
  });
}

/** Page où relier de nouveau, ouverte sur le restaurant touché. */
export const pageConnexions = (establishmentId: string | null) =>
  `/administration/connexions${establishmentId ? `?e=${establishmentId}` : ""}`;
