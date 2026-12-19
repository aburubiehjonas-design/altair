# Stocks & inventaires

Inventaires (par zone, express, import), stock théorique, pertes, transferts, dates limites, seuils, ratio matière.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/stocks`, `/stocks/dates-limites`, `/stocks/ecarts`, `/stocks/inventaires`, `/stocks/inventaires/[id]`, `/stocks/inventaires/express`, `/stocks/inventaires/importer`, `/stocks/pertes`, `/stocks/produits`, `/stocks/produits/[id]`, `/stocks/produits/nouveau`, `/stocks/ratio-matiere`, `/stocks/rotation`, `/stocks/seuils`, `/stocks/transferts`, `/stocks/transferts/[id]`, `/stocks/transferts/nouveau`

## Services

`src/lib/services/purchasing/inventory-import.ts`, `src/lib/services/purchasing/stock-transfer-moves.ts`, `src/lib/services/purchasing/stock-transfers.ts`, `src/lib/services/purchasing/stock.ts`

## Tables

Écrites : `inventories`, `inventory_lines`, `purchase_items`, `recipe_lines`, `recipe_versions`, `recipes`, `stock_transfer_lines`, `stock_transfers`.

Lues : `catalog_price_changes`, `establishments`, `pennylane_item_prices`, `purchase_invoice_lines`, `purchase_invoices`, `purchase_order_lines`, `purchase_orders`, `suppliers`, `users`.

## Règles

- Un inventaire validé est figé, y compris directement en base (déclencheurs de la migration 0004, `inventories_frozen`).
- Les quantités en stock sont calculées (inventaire validé + réceptions − pertes ± transferts), jamais saisies comme un total.
- Un transfert validé ne se modifie plus (`stock_transfers_guard`).

## Tests

49 fichiers de test importent ce module, dont : `tests/integration/stocks-fiches-suite.test.ts`, `tests/integration/stocks-v2-commandes.test.ts`, `tests/integration/achats-audit-lot3.test.ts`, `tests/integration/achats-volume.test.ts`, `tests/integration/ai-price-change.test.ts`, `tests/integration/alerts.test.ts`, `tests/integration/allergen-matrix.test.ts`, `tests/integration/assistant.test.ts`, `tests/integration/automation-drafts.test.ts`, `tests/integration/automation-triggers.test.ts`, `tests/integration/chaine-colis-kilo.test.ts`, `tests/integration/clotures.test.ts`, `tests/integration/company-deletion.test.ts`, `tests/integration/credit-requests.test.ts`, `tests/integration/delivery-note-learning.test.ts` et 34 autres.
