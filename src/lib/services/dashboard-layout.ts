/**
 * Centre de commande personnalisé (v0.161) : fonction choisie, blocs affichés et leur ordre, par membre et par organisation.
 * Permission « dashboard.view » ; la ligne appartient à la personne (user_id + organization_id) ; audit à chaque enregistrement.
 * Règles : src/lib/dashboard/layouts.ts.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { DASHBOARD_BLOCKS, blockDef, defaultSize, isBlockKey, isPreset, isWidgetSize, presetBlocks, resolveLayout, sizesFor, suggestedPreset, type BlockKey, type LayoutBlock, type PresetCode } from "@/lib/dashboard/layouts";
import { writeAudit } from "./audit";

export class LayoutError extends Error {}

export async function getDashboardLayout(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  const l = schema.dashboardLayouts;
  const [row] = await dbx.select().from(l).where(and(eq(l.userId, ctx.userId), eq(l.organizationId, ctx.organizationId)));
  const resolved = resolveLayout(row ?? null, suggestedPreset(ctx.role));
  return {
    ...resolved, saved: !!row, suggested: suggestedPreset(ctx.role),
    /** Blocs que le rôle peut voir : les autres ne sont ni affichés ni proposés. */
    allowed: (k: BlockKey) => hasPermission(ctx, blockDef(k).permission),
  };
}

async function save(ctx: AccessContext, preset: PresetCode, blocks: LayoutBlock[], dbx: DB) {
  const l = schema.dashboardLayouts;
  await dbx.transaction(async (tx) => {
    await tx.insert(l).values({ userId: ctx.userId, organizationId: ctx.organizationId, preset, blocks, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [l.userId, l.organizationId], set: { preset, blocks, updatedAt: new Date() } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "dashboard.layout", entityType: "user", entityId: ctx.userId, after: { preset, blocks } });
  });
}

/** Applique une fonction : ses blocs, dans son ordre. */
export async function applyDashboardPreset(ctx: AccessContext, preset: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  if (!isPreset(preset)) throw new LayoutError("Fonction inconnue.");
  await save(ctx, preset, presetBlocks(preset), dbx);
}

/**
 * Disposition personnalisée : ordre (rang 1, 2, 3…), widgets affichés et taille (petit, moyen, large). Les blocs non transmis
 * gardent leur place, masqués. Rangs égaux : ordre d'origine conservé. Taille absente ou non proposée : taille par défaut.
 */
export async function saveDashboardLayout(ctx: AccessContext, input: { key: string; visible: boolean; rank: number; size?: string }[], dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  const clean = input.filter((b) => isBlockKey(b.key) && Number.isFinite(b.rank));
  if (!clean.length) throw new LayoutError("Aucun bloc reçu.");
  const keys = new Set(clean.map((b) => b.key));
  if (keys.size !== clean.length) throw new LayoutError("Bloc en double.");
  const ordered = clean.map((b, i) => ({ ...b, i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((b): LayoutBlock => {
    const key = b.key as BlockKey;
    return { key, visible: b.visible, size: isWidgetSize(b.size) && sizesFor(key).includes(b.size) ? b.size : defaultSize(key) };
  });
  const rest = DASHBOARD_BLOCKS.filter((b) => !keys.has(b.key)).map((b): LayoutBlock => ({ key: b.key, visible: false, size: defaultSize(b.key) }));
  await save(ctx, "perso", [...ordered, ...rest], dbx);
}

/** Retour à l'affichage par défaut (Complet). */
export async function resetDashboardLayout(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  const l = schema.dashboardLayouts;
  await dbx.transaction(async (tx) => {
    await tx.delete(l).where(and(eq(l.userId, ctx.userId), eq(l.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "dashboard.layout_reset", entityType: "user", entityId: ctx.userId });
  });
}
