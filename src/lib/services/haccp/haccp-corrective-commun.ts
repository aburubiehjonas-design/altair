/** Ouverture d'une action corrective HACCP, partagée par la saisie et les contrôles automatiques. */
import { jourParis } from "@/lib/format/date-heure";
import { and, eq } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { type CorrectiveSource } from "@/lib/haccp/automation";
import { writeAudit } from "@/lib/services/core/audit";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Jour à Paris. Un seul format pour tous les appels : en créer un par étiquette pesait sur chaque passe (C10-168). */
export const parisDay = (d: Date) => jourParis(d);
export const CA = schema.haccpCorrectiveActions;

export type OpenInput = {
  organizationId: string;
  establishmentId: string;
  source: CorrectiveSource;
  sourceId?: string | null;
  dedupKey: string | null;
  title: string;
  detail?: string | null;
  detectedAt?: Date;
  createdBy?: string | null;
};

/** Ouvre une action corrective (idempotent par dedupKey). Renvoie son id, ou celui de l'action déjà ouverte pour ce même écart. */
export async function openCorrectiveActionTx(tx: Tx | DB, o: OpenInput): Promise<string> {
  const [row] = await tx
    .insert(CA)
    .values({
      organizationId: o.organizationId,
      establishmentId: o.establishmentId,
      source: o.source,
      sourceId: o.sourceId ?? null,
      dedupKey: o.dedupKey,
      title: o.title.slice(0, 200),
      detail: o.detail?.slice(0, 2000) ?? null,
      detectedAt: o.detectedAt ?? new Date(),
      createdBy: o.createdBy ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (row) {
    await writeAudit(tx, {
      organizationId: o.organizationId,
      userId: o.createdBy ?? null,
      action: "haccp_corrective.open",
      entityType: "haccp_corrective_action",
      entityId: row.id,
      after: row,
    });
    return row.id;
  }
  const [existing] = await tx
    .select({ id: CA.id })
    .from(CA)
    .where(and(eq(CA.organizationId, o.organizationId), eq(CA.dedupKey, o.dedupKey!)));
  return existing!.id;
}
