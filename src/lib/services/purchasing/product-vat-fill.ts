/**
 * TVA des produits déjà importés sans taux (Jonas, 25/12/2026) : mise en un geste d'après leur famille. Seules les cases vides
 * sont remplies, un taux choisi à la main ou lu dans un fichier ne bouge jamais ; un produit inconnu reste « TVA à choisir ».
 */
import { pushTo } from "@/lib/cache/memo";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { guessVat } from "@/lib/purchasing/import-vat";
import { writeAudit } from "@/lib/services/core/audit";

async function blankVat(ctx: AccessContext, dbx: DB) {
  const I = schema.purchaseItems,
    S = schema.suppliers;
  const rows = await dbx
    .select({ id: I.id, name: I.name, family: I.family, category: I.category, supplierFamily: S.family })
    .from(I)
    .leftJoin(S, and(eq(S.id, I.defaultSupplierId), eq(S.organizationId, ctx.organizationId)))
    .where(and(eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt), isNull(I.vatRate)));
  return rows.map((r) => ({ id: r.id, name: r.name, rate: guessVat(r) }));
}

/** Produits en service sans taux : ceux que leur famille permet de remplir, et ceux à choisir à la main. */
export async function productsWithoutVat(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const rows = await blankVat(ctx, dbx);
  const known = rows.filter((r) => r.rate !== null).length;
  return { known, unknown: rows.length - known };
}

export async function fillProductVat(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const I = schema.purchaseItems;
  return dbx.transaction(async (tx) => {
    const rows = await blankVat(ctx, tx as unknown as DB);
    const byRate = new Map<string, string[]>();
    for (const r of rows) if (r.rate) pushTo(byRate, r.rate, r.id);
    const filled: { itemId: string; vatRate: string }[] = [];
    for (const [rate, ids] of byRate) {
      const done = await tx
        .update(I)
        .set({ vatRate: rate, updatedAt: new Date() })
        // Un collègue a pu choisir un taux entre-temps : il garde le sien.
        .where(and(eq(I.organizationId, ctx.organizationId), inArray(I.id, ids), isNull(I.vatRate)))
        .returning({ id: I.id });
      filled.push(...done.map((d) => ({ itemId: d.id, vatRate: rate })));
    }
    if (filled.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "product.vat",
        entityType: "purchase_item",
        entityId: null,
        after: { source: "famille", filled },
      });
    return { filled: filled.length, unknown: rows.filter((r) => r.rate === null).length };
  });
}
