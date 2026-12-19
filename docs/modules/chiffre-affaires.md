# Chiffre d'affaires & statistiques

Ventes importées de la caisse, analyses, tickets, serveurs et challenges de vente.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/ventes`, `/ventes/analyse`, `/ventes/challenges`, `/ventes/challenges/[id]`, `/ventes/reglages`, `/ventes/serveurs`, `/ventes/tickets`, `/ventes/tickets/detail`

## Services

`src/lib/services/finance/sales-detail.ts`, `src/lib/services/finance/sales-import-profiles.ts`, `src/lib/services/finance/sales-settings.ts`, `src/lib/services/finance/sales.ts`, `src/lib/services/steering/reporting.ts`, `src/lib/services/steering/reports.ts`

## Tables

Écrites : `email_attachments`, `report_schedules`, `sales_entries`, `sales_import_batches`, `sales_payments`.

Lues : `audit_log`, `automation_settings`, `bank_accounts`, `bank_transactions`, `establishments`, `fixed_assets`, `integration_connections`, `inventories`, `inventory_lines`, `memberships`, `organizations`, `pennylane_category_mappings`, `pennylane_category_spreads`, `pennylane_match_decisions`, `pennylane_records`, `purchase_invoices`, `purchase_items`, `quotes`, `sales_families`, `sales_family_rules`, `sales_import_profiles`, `sales_service_periods`, `suppliers`, `users`.

## Règles

- La caisse (Cashpad) reste la source officielle ; ALTAIR garde une copie importée par fichier.
- Les lignes de ventes sont immuables (déclencheur `sales_entries_immutable`) ; on annule un import entier (lot), jamais une ligne.
- Un même fichier ne s'importe qu'une fois (empreinte par lot) ; TTC = HT + TVA vérifié à l'import.

## Tests

53 fichiers de test importent ce module, dont : `tests/unit/finance-chiffres-vrais.test.ts`, `tests/integration/accounting-balance.test.ts`, `tests/integration/ai-price-change.test.ts`, `tests/integration/automation-triggers.test.ts`, `tests/integration/books-revenue.test.ts`, `tests/integration/budget-history.test.ts`, `tests/integration/budget.test.ts`, `tests/integration/cash-position.test.ts`, `tests/integration/challenges.test.ts`, `tests/integration/charges-fixes.test.ts`, `tests/integration/closing-report.test.ts`, `tests/integration/company-deletion.test.ts`, `tests/integration/establishment-deletion.test.ts`, `tests/integration/food-cost.test.ts`, `tests/integration/forecast.test.ts` et 38 autres.
