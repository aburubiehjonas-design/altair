# Finance / comptabilité (Pennylane)

Trésorerie, Pennylane (factures, à payer, catégories), bénéfice, budget, charges, prévisions, clôtures, exports comptables.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/banque`, `/banque/comptes`, `/banque/import`, `/banque/mouvements`, `/banque/mouvements/[id]`, `/banque/operations`, `/banque/operations/[id]`, `/banque/pennylane`, `/banque/previsions`, `/banque/releves`, `/banque/tresorerie`, `/finance`, `/finance/a-payer`, `/finance/a-payer/fournisseurs-prevenus`, `/finance/abonnements`, `/finance/benefice`, `/finance/budget`, `/finance/categories-pennylane`, `/finance/charges`, `/finance/charges-fixes`, `/finance/clotures`, `/finance/commissions`, `/finance/comptable`, `/finance/comptable/ecritures`, `/finance/comptable/exports`, `/finance/factures`, `/finance/factures/[id]`, `/finance/factures/clients`, `/finance/factures/clients/nouvelle`, `/finance/factures/deposer`, `/finance/masse-salariale`, `/finance/mon-argent`, `/finance/pre-bilan`, `/finance/previsions`, `/finance/resultat`, `/finance/simulations`

## Services

`src/lib/services/finance/accounting-balance.ts`, `src/lib/services/finance/accounting-ledger.ts`, `src/lib/services/finance/admin-calendar.ts`, `src/lib/services/finance/bank-operations.ts`, `src/lib/services/finance/bank.ts`, `src/lib/services/finance/bank-commun.ts`, `src/lib/services/finance/bank-mouvements.ts`, `src/lib/services/finance/bank-releves.ts`, `src/lib/services/finance/bank-tresorerie.ts`, `src/lib/services/finance/budget.ts`, `src/lib/services/finance/business-docs.ts`, `src/lib/services/finance/cash-counts.ts`, `src/lib/services/finance/cash-position.ts`, `src/lib/services/finance/closing-report.ts`, `src/lib/services/finance/credit-auto.ts`, `src/lib/services/finance/credit-requests.ts`, `src/lib/services/finance/customer-invoices.ts`, `src/lib/services/finance/expenses.ts`, `src/lib/services/finance/fixed-assets.ts`, `src/lib/services/finance/fixed-charges.ts`, `src/lib/services/finance/forecast-calendar.ts`, `src/lib/services/finance/forecast.ts`, `src/lib/services/finance/investments.ts`, `src/lib/services/finance/invoice-board.ts`, `src/lib/services/finance/invoice-detail.ts`, `src/lib/services/finance/month-close.ts`, `src/lib/services/finance/payables.ts`, `src/lib/services/finance/pennylane-categories.ts`, `src/lib/services/finance/pennylane-changes.ts`, `src/lib/services/finance/pennylane-diagnostic.ts`, `src/lib/services/finance/pennylane-lists.ts`, `src/lib/services/finance/pennylane-matches.ts`, `src/lib/services/finance/pennylane-prices.ts`, `src/lib/services/finance/pennylane-write.ts`, `src/lib/services/finance/pennylane-write-commun.ts`, `src/lib/services/finance/pennylane-write-banque.ts`, `src/lib/services/finance/pennylane-write-commandes.ts`, `src/lib/services/finance/pennylane-write-creation.ts`, `src/lib/services/finance/pennylane-write-ventes.ts`, `src/lib/services/finance/pennylane.ts`, `src/lib/services/finance/pennylane-commun.ts`, `src/lib/services/finance/pennylane-connexion.ts`, `src/lib/services/finance/pennylane-synchro.ts`, `src/lib/services/finance/pennylane-apercu.ts`, `src/lib/services/finance/period-close.ts`, `src/lib/services/finance/period-guard.ts`, `src/lib/services/finance/pre-bilan.ts`, `src/lib/services/finance/profit.ts`, `src/lib/services/finance/quotes.ts`, `src/lib/services/finance/sales-detail.ts`, `src/lib/services/finance/sales-import-profiles.ts`, `src/lib/services/finance/sales-settings.ts`, `src/lib/services/finance/sales.ts` et 2 autres

## Tables

Écrites : `bank_accounts`, `bank_imports`, `bank_rules`, `bank_transactions`, `business_documents`, `cash_counts`, `cash_plan_items`, `cash_withdrawals`, `companies`, `credit_request_lines`, `credit_request_photos`, `credit_requests`, `email_attachments`, `expense_entries`, `file_downloads`, `fixed_assets`, `integration_connections`, `integration_sync_runs`, `investment_scenarios`, `pennylane_category_mappings`, `pennylane_category_spreads`, `pennylane_records`, `purchase_invoices`, `quotes`, `sales_entries`, `sales_import_batches`, `sales_payments`, `stock_losses`, `treasury_settings`.

Lues : `audit_log`, `business_document_versions`, `checklist_runs`, `checklist_templates`, `clock_events`, `customers`, `delivery_note_scans`, `employee_contracts`, `employee_health_coverages`, `employee_transport_allowances`, `employees`, `establishments`, `forecast_events`, `inventories`, `invoice_label_links`, `monthly_budgets`, `organizations`, `payroll_bonuses`, `payroll_month_closings`, `payroll_parameters`, `pennylane_item_prices`, `pennylane_match_decisions`, `period_closes`, `purchase_invoice_lines`, `purchase_items`, `purchase_order_lines`, `purchase_orders`, `reservation_exceptions`, `reservations`, `reviews` et 9 autres.

## Règles

- Pennylane reste la comptabilité officielle ; la banque n'est lue qu'à travers Pennylane.
- Aucun flottant dans un calcul d'argent (`Money`, `toDecimal`) ; chaque chiffre affiché vient d'un `Figure` (source, formule, période, fiabilité).
- Une estimation n'est jamais présentée comme un résultat comptable.

## Tests

108 fichiers de test importent ce module, dont : `tests/integration/finance-chiffres-vrais.test.ts`, `tests/integration/finance-ecrire-sans-risque.test.ts`, `tests/unit/finance-acces-simplicite.test.ts`, `tests/unit/finance-chiffres-vrais.test.ts`, `tests/unit/finance-invariants.test.ts`, `tests/integration/abonnements.test.ts`, `tests/integration/accounting-balance.test.ts`, `tests/integration/achats-audit-lot2.test.ts`, `tests/integration/achats-audit-lot3.test.ts`, `tests/integration/ai-price-change.test.ts`, `tests/integration/alerts.test.ts`, `tests/integration/automation-triggers.test.ts`, `tests/integration/bank-delete.test.ts`, `tests/integration/bank.test.ts`, `tests/integration/books-revenue.test.ts` et 93 autres.
