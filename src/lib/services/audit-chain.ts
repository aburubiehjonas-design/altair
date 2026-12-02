/**
 * Intégrité du journal d'audit (TRA-001) : chaque ligne porte l'empreinte SHA-256 de la précédente, posée en base par
 * le déclencheur `altair_audit_chain` (migration « registres inviolables »). La vérification recalcule toute la chaîne
 * de l'organisation et signale la première ligne manquante ou modifiée. Lecture seule : rien n'est écrit.
 */
import { sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";

/**
 * `last` : dernière ligne (numéro et début d'empreinte). La suppression des DERNIÈRES lignes ne casse pas la chaîne :
 * elle se voit en comparant à une vérification précédente (numéro plus petit ou empreinte différente).
 */
export interface AuditChainStatus { ok: boolean; lines: number; broken: { seq: number | null; reason: string } | null; last: { seq: number; hash: string } | null; checkedAt: Date }

export async function verifyAuditChain(ctx: AccessContext, dbx: DB = defaultDb): Promise<AuditChainStatus> {
  assertPermission(ctx, "audit.view");
  const [bad, count, last] = await Promise.all([
    dbx.execute<{ chain_seq: string | null; reason: string }>(sql`SELECT chain_seq, reason FROM altair_audit_verify(${ctx.organizationId})`),
    dbx.execute<{ n: string }>(sql`SELECT count(*)::text AS n FROM audit_log WHERE chain_key = ${ctx.organizationId}`),
    dbx.execute<{ s: string; h: string }>(sql`SELECT chain_seq::text AS s, row_hash AS h FROM audit_log WHERE chain_key = ${ctx.organizationId} ORDER BY chain_seq DESC LIMIT 1`),
  ]);
  const b = bad.rows[0], l = last.rows[0];
  return { ok: !b, lines: Number(count.rows[0]?.n ?? 0), broken: b ? { seq: b.chain_seq === null ? null : Number(b.chain_seq), reason: b.reason } : null,
    last: l ? { seq: Number(l.s), hash: l.h.slice(0, 16) } : null, checkedAt: new Date() };
}
