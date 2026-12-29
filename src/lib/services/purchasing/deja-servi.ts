import { sql } from "drizzle-orm";
import type { DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Le produit a-t-il déjà servi (facture, commande, inventaire, fiche technique, perte, avoir, transfert, demande de prix,
 * commande type, seuil de stock, DLC suivie, réception, étiquette HACCP ou de cuisine) ? Sans contrôle de droits : appelé par des écritures qui ont déjà fait les leurs.
 */
export async function itemHasHistory(tx: Tx, itemId: string): Promise<boolean> {
  const r = await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM purchase_invoice_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM purchase_order_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM inventory_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM recipe_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_losses WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM credit_request_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_transfer_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM price_request_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM order_template_lines WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM item_stock_settings WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM stock_expiry_lots WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM reception_control_lines WHERE item_id = ${itemId}) OR EXISTS (SELECT 1 FROM trace_labels WHERE item_id = ${itemId})
    OR EXISTS (SELECT 1 FROM kitchen_labels WHERE item_id = ${itemId}) AS used`);
  return Boolean((r.rows[0] as { used?: boolean } | undefined)?.used);
}

/**
 * Le fournisseur a-t-il déjà servi (commande, facture, commande type, avoir, contrôle de réception, demande de prix, registre,
 * immobilisation, document reçu par e-mail) ? Même usage que ci-dessus : une fiche dont le restaurant se sert n'est jamais archivée d'elle-même (C12-357).
 */
export async function supplierHasHistory(tx: Tx, supplierId: string): Promise<boolean> {
  const r = await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM purchase_orders WHERE supplier_id = ${supplierId})
    OR EXISTS (SELECT 1 FROM purchase_invoices WHERE supplier_id = ${supplierId}) OR EXISTS (SELECT 1 FROM order_templates WHERE supplier_id = ${supplierId})
    OR EXISTS (SELECT 1 FROM credit_requests WHERE supplier_id = ${supplierId}) OR EXISTS (SELECT 1 FROM reception_controls WHERE supplier_id = ${supplierId})
    OR EXISTS (SELECT 1 FROM price_request_suppliers WHERE supplier_id = ${supplierId}) OR EXISTS (SELECT 1 FROM register_entries WHERE supplier_id = ${supplierId})
    OR EXISTS (SELECT 1 FROM fixed_assets WHERE supplier_id = ${supplierId})
    OR EXISTS (SELECT 1 FROM mail_documents WHERE supplier_id = ${supplierId}) AS used`);
  return Boolean((r.rows[0] as { used?: boolean } | undefined)?.used);
}
