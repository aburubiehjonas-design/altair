import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export async function writeAudit(
  dbx: DB | Tx,
  entry: { organizationId: string | null; userId: string | null; action: string; entityType: string; entityId?: string | null; before?: unknown; after?: unknown; ip?: string | null },
): Promise<void> {
  await dbx.insert(schema.auditLog).values({
    organizationId: entry.organizationId,
    userId: entry.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: entry.ip ?? null,
  });
}
