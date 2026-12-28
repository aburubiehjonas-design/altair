# Achats : commandes, mercuriale, fournisseurs

Catalogue et commandes (tablette et téléphone), mercuriales, fournisseurs, réceptions, factures, avoirs, budgets, contrôle commande / bon de livraison / facture.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/achats`, `/achats/accueil`, `/achats/appareils`, `/achats/avoirs`, `/achats/avoirs/[id]`, `/achats/avoirs/[id]/imprimer`, `/achats/avoirs/nouvelle`, `/achats/budgets`, `/achats/catalogue`, `/achats/commandes`, `/achats/commandes-groupees`, `/achats/commandes-groupees/[id]`, `/achats/commandes/[id]`, `/achats/commandes/[id]/bon`, `/achats/commandes/du-jour`, `/achats/commandes/nouvelle`, `/achats/commandes/recurrentes`, `/achats/commandes/recurrentes/[id]`, `/achats/comparatif`, `/achats/controle`, `/achats/demandes-de-prix/[[...rest]]`, `/achats/etablissements`, `/achats/factures`, `/achats/factures/[id]`, `/achats/factures/nouvelle`, `/achats/mercuriales`, `/achats/mercuriales/categories`, `/achats/mercuriales/deposer`, `/achats/mercuriales/importer`, `/achats/mercuriales/photos`, `/achats/prix`, `/achats/prix/[itemId]`, `/achats/prix/hausses`, `/achats/prix/pennylane`, `/achats/receptions`, `/achats/reglages`, `/achats/tableau-de-bord`, `/fournisseurs`, `/fournisseurs/[id]`, `/fournisseurs/[id]/tarifs`, `/fournisseurs/importer`

## Services

`src/lib/services/purchasing/orders.ts`, `src/lib/services/purchasing/orders-commun.ts`, `src/lib/services/purchasing/orders-controle.ts`, `src/lib/services/purchasing/orders-envoi.ts`, `src/lib/services/purchasing/orders-lecture.ts`, `src/lib/services/purchasing/orders-reception.ts`, `src/lib/services/purchasing/products.ts`, `src/lib/services/purchasing/products-commun.ts`, `src/lib/services/purchasing/stocks-niveaux.ts`, `src/lib/services/purchasing/stocks-mouvements.ts`, `src/lib/services/purchasing/stocks-pertes.ts`, `src/lib/services/purchasing/purchases.ts`, `src/lib/services/purchasing/supplier-control.ts`, `src/lib/services/purchasing/supplier-control-commun.ts`, `src/lib/services/purchasing/supplier-control-ecarts.ts`, `src/lib/services/purchasing/supplier-control-factures.ts`, `src/lib/services/purchasing/supplier-customer-refs.ts`, `src/lib/services/purchasing/supplier-deletion.ts`, `src/lib/services/purchasing/supplier-directory.ts`, `src/lib/services/purchasing/supplier-import.ts`, `src/lib/services/purchasing/supplier-offers.ts`, `src/lib/services/purchasing/supplier-offers-commun.ts`, `src/lib/services/purchasing/supplier-offers-comparaison.ts`, `src/lib/services/purchasing/supplier-offers-lecture.ts`, `src/lib/services/purchasing/supplier-offers-prix.ts`, `src/lib/services/purchasing/supplier-package.ts`, `src/lib/services/purchasing/supplier-payment-notices.ts`, `src/lib/services/purchasing/supplier-rating.ts`

## Tables

Écrites : `catalog_price_changes`, `credit_requests`, `delivery_note_scans`, `email_attachments`, `integration_connections`, `item_stock_settings`, `order_templates`, `purchase_invoice_lines`, `purchase_invoices`, `purchase_items`, `purchase_order_lines`, `purchase_orders`, `stock_losses`, `supplier_customer_refs`, `supplier_logos`, `supplier_offer_prices`, `supplier_offers`, `supplier_payment_notice_settings`, `suppliers`.

Lues : `companies`, `email_outbox`, `establishments`, `fixed_assets`, `inventories`, `inventory_lines`, `mail_documents`, `organizations`, `pennylane_item_prices`, `pennylane_records`, `price_request_suppliers`, `purchase_families`, `purchase_order_groups`, `reception_controls`, `register_entries`, `stock_rotation_settings`, `stock_transfer_lines`, `stock_transfers`, `supplier_payment_notices`, `users`.

## Règles

- Le prix d'un produit vient de l'offre du fournisseur et de son historique daté (`supplier_offers`, `supplier_offer_prices`) ; `purchase_items.catalog_price_ht` n'en est qu'une copie du dernier prix.
- Une commande validée part par e-mail au fournisseur (PDF), puis devient une réception attendue.
- Chaque restaurant gère ses propres fournisseurs et mercuriales (choix du porteur du 11/12/2026).

## Tests

128 fichiers de test importent ce module, dont : `tests/integration/achats-audit-lot2.test.ts`, `tests/integration/achats-audit-lot3.test.ts`, `tests/integration/achats-brouillons-accueil.test.ts`, `tests/integration/achats-commande-email.test.ts`, `tests/integration/achats-lot2.test.ts`, `tests/integration/achats-lot3.test.ts`, `tests/integration/achats-module.test.ts`, `tests/unit/achats-lot3.test.ts`, `tests/integration/abonnements.test.ts`, `tests/integration/ai-actions.test.ts`, `tests/integration/ai-price-change.test.ts`, `tests/integration/alerts.test.ts`, `tests/integration/allergen-matrix.test.ts`, `tests/integration/assistant.test.ts`, `tests/integration/audit-lot2.test.ts` et 113 autres.
