import { and, eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { D, packsFor } from "@/lib/finance";
import { orderPack } from "@/lib/purchasing/pack-count";

type Packed = Parameters<typeof orderPack>[0];

/**
 * Commandes récurrentes comptées dans le colis de la fiche : quand ce colis change (ajouté, retiré, ou lu dans un nouveau nom),
 * « 3 bouteilles » préparaient 3 cartons de 6 au passage suivant. La quantité réelle est gardée, arrondie au colis supérieur.
 * Interne : l'appelant a vérifié le droit et que le produit est à l'organisation. Rend le nombre de lignes changées.
 */
export async function repackTemplatesUnchecked(
  tx: Pick<DB, "select" | "update">,
  org: string,
  itemId: string,
  before: Packed,
  after: Packed,
): Promise<number> {
  const L = schema.orderTemplateLines;
  const was = new D(orderPack(before).size ?? 1),
    now = orderPack(after).size;
  if (was.eq(now ?? 1)) return 0;
  const lines = await tx
    .select({ id: L.id, amount: L.amount })
    .from(L)
    .where(and(eq(L.organizationId, org), eq(L.itemId, itemId)));
  for (const l of lines)
    await tx
      .update(L)
      .set({ amount: packsFor(new D(l.amount).times(was), now ? new D(now) : null).toFixed(4) })
      .where(eq(L.id, l.id));
  return lines.length;
}
