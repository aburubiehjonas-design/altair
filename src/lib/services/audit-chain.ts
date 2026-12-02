/**
 * Intégrité du journal d'audit (TRA-001) : chaque ligne porte l'empreinte SHA-256 de la précédente, posée en base par
 * le déclencheur `altair_audit_chain` (migration « registres inviolables »). La vérification recalcule toute la chaîne
 * de l'organisation et signale la première ligne manquante ou modifiée. Lecture seule : rien n'est écrit.
 */
import { sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";

export interface AuditChainStatus { ok: boolean; lines: number; broken: { seq: number; reason: string } | null; checkedAt: Date }

export async function verifyAuditChain(ctx: AccessContext, dbx: DB = defaultDb): Promise<AuditChainStatus> {
  assertPermission(ctx, "audit.view");
  const [bad, count] = await Promise.all([
    dbx.execute<{ chain_seq: string; reason: string }>(sql`SELECT chain_seq, reason FROM altair_audit_verify(${ctx.organizationId})`),
    dbx.execute<{ n: string }>(sql`SELECT count(*)::text AS n FROM audit_log WHERE chain_key = ${ctx.organizationId}`),
  ]);
  const b = bad.rows[0];
  return { ok: !b, lines: Number(count.rows[0]?.n ?? 0), broken: b ? { seq: Number(b.chain_seq), reason: b.reason } : null, checkedAt: new Date() };
}
