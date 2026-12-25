import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { HABIT_WINDOW_DAYS, habitsFromGroups, type Habit } from "@/lib/purchasing/order-habits";

type Groupe = { itemId: string; supplierId: string; quantities: string[]; days: string[] };
const KEPT_GROUPS = new LectureGardee<readonly Groupe[]>((v) => v.reduce((n, r) => n + r.days.length, 0), 80_000);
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
  // Début de la fenêtre à l'heure ronde : la même lecture sert toute l'heure si aucun bon n'a changé (vitesse, tour 29).
  const since = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 - HABIT_WINDOW_DAYS * 86_400_000);
  const org = ctx.organizationId;
  // Audit vitesse du 21/12 : la base regroupe par produit et fournisseur (une ligne par couple au lieu d'une par ligne de
  // bon, ~1 100 → ~100 au restaurant test) et donne le jour de Paris ; la règle (médianes exactes) reste en TypeScript.
  const day = sql<string>`to_char(${O.orderedAt} at time zone 'Europe/Paris', 'YYYY-MM-DD')`;
  const read = async () =>
    dbx
      .select({
        itemId: L.itemId,
        supplierId: O.supplierId,
        quantities: sql<string[]>`array_agg(${L.quantity}::text)`,
        days: sql<string[]>`array_agg(${day})`,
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
          // Un reliquat est le reste de la même commande, pas une deuxième : compté, il rendait un produit « habituel » dès le
          // premier bon et tirait la quantité proposée vers le bas (C03-132).
          isNull(O.backorderOfId),
          // Bon reçu avant que le produit passe au litre : « 3 » y compte des fûts (C03-077).
          sql`NOT (${O.status} = 'received' AND ${I.unitConvertedAt} IS NOT NULL AND ${O.updatedAt} < ${I.unitConvertedAt})`,
        ),
      )
      .groupBy(L.itemId, O.supplierId);
  const rows =
    dbx === defaultDb
      ? await KEPT_GROUPS.lire(
          `${org}|${establishmentId}|${since.toISOString()}`,
          () =>
            empreinteDe(dbx, [
              { suivie: "purchase_orders", org, scopes: [establishmentId] },
              { suivie: "purchase_order_lines", org },
              { table: I, where: eq(I.organizationId, org) },
            ]),
          read,
        )
      : await read();
  return habitsFromGroups(
    // En unités de stock (C03-001) : Commander la ramène aux colis du fournisseur choisi.
    rows.map((r) => ({ ...r, pack: null })),
    PARIS_DAY.format(now),
  );
}
