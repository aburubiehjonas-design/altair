import { and, eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

/**
 * Fiches techniques dosées dans une unité que le produit n'a plus (« 1 bouteille » d'un produit désormais au fût) : le coût du
 * plat devenait inconnu. Les lignes en cours et les anciennes versions suivent, avec la quantité donnée par `quantity`.
 * Interne : l'appelant a vérifié le droit et que le produit est à l'organisation. Rend le nombre de lignes en cours changées.
 */
export async function moveRecipeDosesUnchecked(
  tx: Pick<DB, "select" | "update">,
  org: string,
  itemId: string,
  from: string,
  to: string,
  quantity: (q: string) => string,
): Promise<number> {
  const R = schema.recipeLines,
    V = schema.recipeVersions;
  const doses = await tx
    .select({ id: R.id, quantity: R.quantity })
    .from(R)
    .where(and(eq(R.organizationId, org), eq(R.itemId, itemId), eq(R.unit, from)));
  for (const r of doses)
    await tx
      .update(R)
      .set({ quantity: quantity(r.quantity), unit: to })
      .where(eq(R.id, r.id));
  const versions = await tx
    .select({ id: V.id, lines: V.lines })
    .from(V)
    .where(and(eq(V.organizationId, org), sql`${V.lines} @> ${JSON.stringify([{ itemId, unit: from }])}::jsonb`));
  for (const v of versions)
    await tx
      .update(V)
      .set({
        lines: v.lines.map((l) =>
          l.itemId === itemId && l.unit === from ? { ...l, quantity: quantity(l.quantity), unit: to } : l,
        ),
      })
      .where(eq(V.id, v.id));
  return doses.length;
}
