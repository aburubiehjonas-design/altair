import { and, eq, gte, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { HABIT_WINDOW_DAYS, orderHabits, type Habit, type HabitLine } from "@/lib/purchasing/order-habits";

const PARIS_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" });

/**
 * Habitudes de commande d'un établissement (lot 2 Achats, A-14/A-15) : bons envoyés, confirmés ou reçus
 * des 8 dernières semaines, lus pour l'organisation et l'établissement de la personne seulement.
 */
export async function establishmentOrderHabits(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<Habit[]> {
  assertPermission(ctx, "purchases.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    I = schema.purchaseItems;
  const since = new Date(now.getTime() - HABIT_WINDOW_DAYS * 86_400_000);
  const rows = await dbx
    .select({
      itemId: L.itemId,
      supplierId: O.supplierId,
      orderedAt: O.orderedAt,
      packs: L.packs,
      packSize: L.packSize,
      quantity: L.quantity,
      itemPack: I.packSize,
    })
    .from(L)
    .innerJoin(O, eq(O.id, L.orderId))
    .innerJoin(I, eq(I.id, L.itemId))
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(O.organizationId, ctx.organizationId),
        eq(O.establishmentId, establishmentId),
        inArray(O.status, ["sent", "confirmed", "received"]),
        gte(O.orderedAt, since),
      ),
    );
  const lines: HabitLine[] = rows
    .filter((r) => r.orderedAt)
    .map((r) => ({
      itemId: r.itemId,
      supplierId: r.supplierId,
      day: PARIS_DAY.format(r.orderedAt!),
      packs: r.packs,
      packSize: r.packSize,
      quantity: r.quantity,
    }));
  const itemPack = new Map(rows.map((r) => [r.itemId, r.itemPack] as const));
  return orderHabits(lines, PARIS_DAY.format(now), itemPack);
}
