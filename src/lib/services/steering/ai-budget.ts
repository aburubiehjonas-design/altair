/**
 * Clé Anthropic de l'organisation et dépense du mois (assistant, lecture des bons de livraison et actualités Google partagent le même plafond).
 * Ne vérifie aucun droit : les appelants le font. N'importe aucun autre service (pas de cycle).
 */
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { toDecimal } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";

export const AI_PROVIDER = "anthropic";
export interface AiBudgetConfig {
  monthlyCapUsd: string;
}
export const AI_DELETE_ACTION = "ai.conversation_delete";

export async function aiConnection(organizationId: string, dbx: DB) {
  const [c] = await dbx
    .select()
    .from(schema.integrationConnections)
    .where(
      and(
        eq(schema.integrationConnections.organizationId, organizationId),
        eq(schema.integrationConnections.provider, AI_PROVIDER),
        isNull(schema.integrationConnections.establishmentId),
      ),
    );
  return c ?? null;
}

/** Début du mois en cours à Paris (et non en UTC), en instant. */
const parisMonthStart = (now: Date) =>
  sql`(date_trunc('month', ${now.toISOString()}::timestamptz AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris')`;

/**
 * Dépense du mois (heure de Paris) : messages présents + coût des conversations supprimées ce mois-ci (trace d'audit)
 * + lectures de bons de livraison + suggestions d'actualités Google (v0.133).
 */
export async function aiMonthSpend(organizationId: string, now: Date, dbx: DB): Promise<string> {
  const m = schema.aiMessages,
    a = schema.auditLog,
    n = schema.deliveryNoteScans;
  const from = parisMonthStart(now);
  const month = todayParis(now).slice(0, 7);
  const [r] = await dbx
    .select({ total: sql<string>`coalesce(sum(${m.costUsd}), 0)::text` })
    .from(m)
    .where(and(eq(m.organizationId, organizationId), gte(m.createdAt, from)));
  const [d] = await dbx
    .select({ total: sql<string>`coalesce(sum((${a.after} -> 'costByMonth' ->> ${month})::numeric), 0)::text` })
    .from(a)
    .where(and(eq(a.organizationId, organizationId), eq(a.action, AI_DELETE_ACTION), gte(a.createdAt, from)));
  const [b] = await dbx
    .select({ total: sql<string>`coalesce(sum(${n.costUsd}), 0)::text` })
    .from(n)
    .where(and(eq(n.organizationId, organizationId), gte(n.createdAt, from)));
  const gp = schema.googlePosts;
  const [g] = await dbx
    .select({ total: sql<string>`coalesce(sum(${gp.aiCostUsd}), 0)::text` })
    .from(gp)
    .where(and(eq(gp.organizationId, organizationId), gte(gp.createdAt, from)));
  return toDecimal(r?.total ?? "0")
    .plus(toDecimal(d?.total ?? "0"))
    .plus(toDecimal(b?.total ?? "0"))
    .plus(toDecimal(g?.total ?? "0"))
    .toFixed(2);
}

/** Retire la clé d'IA enregistrée (Réglages › Connexions) : l'assistant a été retiré (v0.760) ; la clé facultative sert encore à la lecture des bons de livraison et aux actualités Google. */
export async function removeAiKey(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  await requireAllEstablishments(ctx, dbx);
  const c = await aiConnection(ctx.organizationId, dbx);
  if (!c) return;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.integrationConnections)
      .set({ secretEnc: null, status: "not_configured", lastError: null })
      .where(eq(schema.integrationConnections.id, c.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ai.disconnect",
      entityType: "integration",
      entityId: null,
    });
  });
}
