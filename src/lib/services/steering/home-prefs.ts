/**
 * Affichage personnel de l'accueil : une ligne par personne et par organisation (`dashboard_layouts`). Droit
 * « dashboard.view » ; chacun ne lit et n'écrit que sa propre ligne ; audit à chaque enregistrement.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { changedVisible, hiddenItems, mergeHomeItems, type HomeItemKey } from "@/lib/home/prefs";
import { writeAudit } from "@/lib/services/core/audit";

const L = schema.dashboardLayouts;
const mine = (ctx: AccessContext) => and(eq(L.userId, ctx.userId), eq(L.organizationId, ctx.organizationId));

export async function homeHidden(ctx: AccessContext, dbx: DB = defaultDb): Promise<ReadonlySet<HomeItemKey>> {
  assertPermission(ctx, "dashboard.view");
  const [row] = await dbx.select({ blocks: L.blocks }).from(L).where(mine(ctx));
  return hiddenItems(row?.blocks);
}

/**
 * Enregistre les éléments affichés. `before` : ce que l'écran montrait à l'ouverture, seules les cases changées depuis sont
 * appliquées ; sans lui, tout élément absent de la liste est masqué.
 */
export async function saveHomeVisible(
  ctx: AccessContext,
  visible: readonly string[],
  before: readonly string[] | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "dashboard.view");
  await dbx.transaction(async (tx) => {
    const [row] = await tx.select().from(L).where(mine(ctx)).for("update");
    const blocks = mergeHomeItems(row?.blocks, before ? changedVisible(row?.blocks, before, visible) : visible);
    await tx
      .insert(L)
      // « perso » : aucune fonction choisie, le menu garde les onglets du rôle.
      .values({ userId: ctx.userId, organizationId: ctx.organizationId, preset: row?.preset ?? "perso", blocks })
      .onConflictDoUpdate({ target: [L.userId, L.organizationId], set: { blocks, updatedAt: new Date() } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dashboard.home.save",
      entityType: "dashboard_layout",
      entityId: ctx.userId,
      before: { hidden: [...hiddenItems(row?.blocks)] },
      after: { hidden: [...hiddenItems(blocks)] },
    });
  });
}
