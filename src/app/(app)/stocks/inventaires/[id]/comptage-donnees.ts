/** Lectures de la page Inventaire (découpée au tour 125 de l'audit 360°, chantier 12). */
import { type getInventory, listItems } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { lateOrders } from "@/lib/services/purchasing/orders-lecture";
import { formatUnitPrice } from "@/lib/finance";
import type { CountRow } from "./comptage-commun";
import { inventoryGroupLabel, inventoryGroupOf } from "@/lib/stock/inventory-groups";
import { zoneOptions } from "@/lib/stock/storage-zones";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";

export type Inventaire = NonNullable<Awaited<ReturnType<typeof getInventory>>>;

/** Ce que l'équipe compte : chaque produit, son stock attendu, son dernier prix, et les commandes pas encore reçues. */
export async function lignesACompter(ctx: AccessContext, { inv, lines }: Inventaire) {
  // Compté puis archivé : il reste à l'écran, sinon sa valeur entrait dans l'inventaire sans que personne ne la voie.
  const items = await listItems(
    ctx,
    undefined,
    lines.map((l) => l.line.itemId),
  );
  const zones = zoneOptions(items.map((i) => i.storageZone));
  const [prices, levels] = await Promise.all([
    lastPricesUnchecked(
      ctx,
      [inv.establishmentId],
      inv.countDate,
      items.map((i) => i.id),
      undefined,
      { currentUnit: true },
    ),
    stockLevels(ctx, inv.establishmentId, { asOf: inv.countDate, theoretical: true, includeArchived: true }),
  ]);
  // Compter le stock ne demande pas le droit de voir les commandes : sans lui, la page s'ouvre sans ce rappel (CMD-374).
  const late = hasPermission(ctx, "purchases.view") ? await lateOrders(ctx, [inv.establishmentId]) : [];
  const theo = new Map(levels.map((l) => [l.item.id, l.quantity]));
  // Attendu selon les ventes (stock compté − consommation théorique des ventes × fiches), seulement pour un produit couvert.
  const expected = new Map(
    levels.map((l) => [
      l.item.id,
      l.theoretical?.covered && l.theoretical.quantity !== null ? l.theoretical.quantity : null,
    ]),
  );
  const counted = new Map(lines.map((l) => [l.line.itemId, l.line.quantity]));
  const rows: CountRow[] = items.map((i) => ({
    itemId: i.id,
    name: i.archivedAt ? `${i.name} (archivé)` : i.name,
    unit: i.unit,
    category: inventoryGroupOf(i.category),
    categoryLabel: inventoryGroupLabel(inventoryGroupOf(i.category)),
    family: i.family,
    zone: i.storageZone,
    packLabel: i.packLabel,
    packSize: i.packSize,
    quantity: counted.get(i.id) ?? "",
    theoretical: theo.get(i.id)?.toString() ?? null,
    expected: expected.get(i.id)?.toString() ?? null,
    unitPrice: prices.get(i.id)?.price.toString() ?? null,
    lastPrice: prices.has(i.id) ? `${formatUnitPrice(prices.get(i.id)!.price)} / ${i.unit}` : null,
    barcode: i.barcode,
  }));
  return { rows, zones, late };
}
