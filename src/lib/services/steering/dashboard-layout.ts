/**
 * Centre de commande personnalisé (v0.161) : fonction choisie, blocs affichés et leur ordre, par membre et par organisation.
 * Permission « dashboard.view » ; la ligne appartient à la personne (user_id + organization_id) ; audit à chaque enregistrement.
 * Règles : src/lib/dashboard/layouts.ts.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  DASHBOARD_BLOCKS,
  blockDef,
  isBlockKey,
  isPreset,
  presetBlocks,
  resolveLayout,
  suggestedPreset,
  type BlockKey,
  type LayoutBlock,
  type PresetCode,
} from "@/lib/dashboard/layouts";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class LayoutError extends DomainError {}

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

async function save(ctx: AccessContext, preset: PresetCode, blocks: LayoutBlock[], dbx: DB) {
  const l = schema.dashboardLayouts;
  await dbx.transaction(async (tx) => {
    await tx
      .insert(l)
      .values({ userId: ctx.userId, organizationId: ctx.organizationId, preset, blocks, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [l.userId, l.organizationId], set: { preset, blocks, updatedAt: new Date() } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dashboard.layout",
      entityType: "user",
      entityId: ctx.userId,
      after: { preset, blocks },
    });
  });
}

/** Applique une fonction : ses blocs, dans son ordre. */
export async function applyDashboardPreset(ctx: AccessContext, preset: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  if (!isPreset(preset)) throw new LayoutError("Fonction inconnue.");
  await save(ctx, preset, presetBlocks(preset), dbx);
}

/**
 * Disposition personnalisée : ordre (rang 1, 2, 3…) et blocs affichés. Les blocs non transmis gardent leur place, masqués.
 * Rangs égaux : ordre d'origine conservé.
 */
export async function saveDashboardLayout(
  ctx: AccessContext,
  input: { key: string; visible: boolean; rank: number }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "dashboard.view");
  const clean = input.filter((b) => isBlockKey(b.key) && Number.isFinite(b.rank));
  if (!clean.length) throw new LayoutError("Aucun bloc reçu.");
  const keys = new Set(clean.map((b) => b.key));
  if (keys.size !== clean.length) throw new LayoutError("Bloc en double.");
  const ordered = clean
    .map((b, i) => ({ ...b, i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((b) => ({ key: b.key as BlockKey, visible: b.visible }));
  const rest = DASHBOARD_BLOCKS.filter((b) => !keys.has(b.key)).map((b) => ({ key: b.key, visible: false }));
  await save(ctx, "perso", [...ordered, ...rest], dbx);
}

/** Retour à l'affichage par défaut (Complet). */
export async function resetDashboardLayout(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  const l = schema.dashboardLayouts;
  await dbx.transaction(async (tx) => {
    await tx.delete(l).where(and(eq(l.userId, ctx.userId), eq(l.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dashboard.layout_reset",
      entityType: "user",
      entityId: ctx.userId,
    });
  });
}
