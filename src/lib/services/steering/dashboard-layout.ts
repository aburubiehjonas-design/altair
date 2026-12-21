/**
 * Centre de commande personnalisé (v0.161) : fonction choisie, blocs affichés et leur ordre, par membre et par organisation.
 * Permission « dashboard.view » ; la ligne appartient à la personne (user_id + organization_id) ; audit à chaque enregistrement.
 * Règles : src/lib/dashboard/layouts.ts.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { blockDef, resolveLayout, suggestedPreset, type BlockKey } from "@/lib/dashboard/layouts";

export async function getDashboardLayout(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  const l = schema.dashboardLayouts;
  const [row] = await dbx
    .select()
    .from(l)
    .where(and(eq(l.userId, ctx.userId), eq(l.organizationId, ctx.organizationId)));
  const resolved = resolveLayout(row ?? null, suggestedPreset(ctx.role));
  return {
    ...resolved,
    saved: !!row,
    suggested: suggestedPreset(ctx.role),
    /** Blocs que le rôle peut voir : les autres ne sont ni affichés ni proposés. */
    allowed: (k: BlockKey) => hasPermission(ctx, blockDef(k).permission),
  };
}
