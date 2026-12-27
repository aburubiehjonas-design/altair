/**
 * Date d'entrée en stock d'une ligne de facture d'achat (CA19-02, C19-215 et C19-216) : une marchandise entre en stock le jour
 * de la livraison, pas le jour de sa facture. Règle partagée par la consommation entre deux inventaires et le résultat estimé.
 * La requête joint `purchase_invoice_lines`, `purchase_invoices` et, à gauche, `purchase_orders` avec {@link deliveredOrderOf}.
 * Aucune donnée lue ici : l'appelant contrôle la permission et le périmètre.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { schema } from "@/lib/db/pool";

const I = schema.purchaseInvoices,
  L = schema.purchaseInvoiceLines,
  O = schema.purchaseOrders;

/** Commande livrée d'une pièce (condition de la jointure à gauche). */
export const deliveredOrderOf = () => and(eq(O.id, I.purchaseOrderId), eq(O.status, "received"));

/** Ligne d'avoir d'un article jamais livré ou facturé en trop, selon les motifs de la demande d'avoir. */
export const neverDelivered = () => creditedOnlyFor(sql`'manquant', 'erreur_quantite'`);

/** Ligne d'avoir dont tous les motifs, dans la demande d'avoir, sont parmi `reasons`. */
const creditedOnlyFor = (reasons: SQL) => sql<boolean>`(${I.kind} = 'credit_note' AND coalesce((
  SELECT bool_and(cl.reason IN (${reasons})) FROM credit_request_lines cl
  WHERE cl.request_id = ${I.creditRequestId}
    AND (cl.item_id = ${L.itemId} OR lower(trim(cl.label)) = lower(trim(${L.label})))), false))`;

/** Avoir d'un prix facturé trop cher : de l'argent rendu, la marchandise est restée (CMD-346). */
export const priceOnlyCredit = () => creditedOnlyFor(sql`'erreur_prix'`);

/** Avoir d'une marchandise déjà sortie du stock par la demande (« retirer du stock ») : la déduire encore la compterait deux fois. */
export const alreadyRemovedFromStock = () => sql<boolean>`(${I.kind} = 'credit_note' AND EXISTS (
  SELECT 1 FROM stock_losses sl WHERE sl.organization_id = ${I.organizationId}
    AND sl.credit_request_id = ${I.creditRequestId} AND sl.item_id = ${L.itemId} AND sl.cancelled_at IS NULL))`;

/**
 * Facture d'une commande livrée, ou avoir d'un article jamais arrivé : jour de la réception. Les autres avoirs (produit rendu,
 * erreur de prix) et les factures sans commande gardent leur date.
 */
export const stockEntryDate = () => sql<string>`CASE WHEN ${I.kind} = 'invoice' OR ${neverDelivered()}
  THEN coalesce(${O.receivedDate}, ${I.invoiceDate}) ELSE ${I.invoiceDate} END`;
