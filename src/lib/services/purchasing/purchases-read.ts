import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";

/** Articles connus (suggestions de saisie). Tous : coupée à 2 000, la liste perdait la fin de l'alphabet (C12-113). */
export async function listTrackedItemNames(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  return dbx
    .select({
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      category: schema.purchaseItems.category,
      vatRate: schema.purchaseItems.vatRate,
    })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
    .orderBy(asc(schema.purchaseItems.name))
    .then((l) => rangerParNom(l, (x) => x.name));
}

/** Produits (identifiant, nom, unité, catégorie) pour les listes de choix. */
export async function listItemRefs(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  return dbx
    .select({
      id: schema.purchaseItems.id,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      category: schema.purchaseItems.category,
    })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
    .orderBy(asc(schema.purchaseItems.name))
    .then((l) => rangerParNom(l, (x) => x.name));
}
