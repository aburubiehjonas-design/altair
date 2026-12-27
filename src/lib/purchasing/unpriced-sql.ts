import { sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";

/**
 * Nombre de lignes d'une commande dont le prix reste inconnu (0 € dans la base, C03-291) : à la commande, prix commandé vide ;
 * une fois reçue, produit livré dont le prix manquait à la commande et manque encore. Commandé à un prix et livré à 0 € : offert.
 * À utiliser dans une requête qui lit `purchase_orders`. Même règle en mémoire : `unpricedLines`.
 */
export const unpricedLinesSql = () => {
  const o = schema.purchaseOrders;
  return sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${o.id} and l.unit_price_ht = 0
    and (${o.status} <> 'received' or (l.received_quantity > 0 and coalesce(l.received_unit_price_ht, 0) = 0)))`;
};
