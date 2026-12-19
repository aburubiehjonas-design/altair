# Masse salariale

Coût employeur prévu et réel (planning, pointages, bulletins), en euros et en % du chiffre d'affaires.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/rh/masse-salariale`, `/finance/masse-salariale`, `/pointeuse/paie`

## Services

`src/lib/services/team/payroll-bonuses.ts`, `src/lib/services/team/payroll-cost.ts`, `src/lib/services/team/payroll-deductions.ts`, `src/lib/services/team/payroll-tracking.ts`, `src/lib/services/team/payroll.ts`

## Tables

Écrites : `payroll_bonuses`, `payroll_deductions`.

Lues : `clock_events`, `employee_contracts`, `employees`, `establishments`, `leave_settings`, `monthly_budgets`, `organizations`, `payroll_parameters`, `planning_absences`, `planning_weeks`, `sales_entries`, `shifts`, `users`.

## Règles

- Le coût employeur n'est pas stocké : il est recalculé à la lecture à partir du contrat et des paramètres datés (`payroll_parameters`, `effective_from`).
- Trois calculs (coût d'un shift, masse salariale, suivi de paie) partagent `chargeRateAt` et `premiumSegments`.
- À la clôture d'un mois, un instantané est gardé (`payroll_month_closings`) : c'est ce qui a été envoyé à la comptable.
- Montants en `Money` / décimaux, jamais en flottant.

## Tests

16 fichiers de test importent ce module, dont : `tests/integration/masse-salariale.test.ts`, `tests/integration/acomptes-repas-export.test.ts`, `tests/integration/automation-triggers.test.ts`, `tests/integration/bande-heures.test.ts`, `tests/integration/emargement.test.ts`, `tests/integration/establishment-deletion.test.ts`, `tests/integration/etiquettes-repas.test.ts`, `tests/integration/month-close.test.ts`, `tests/integration/payroll-bonuses.test.ts`, `tests/integration/payroll-tracking.test.ts`, `tests/integration/payroll.test.ts`, `tests/integration/planning-strip.test.ts`, `tests/integration/previsions-avancees.test.ts`, `tests/integration/rh-payroll.test.ts`, `tests/integration/rh-suivi.test.ts` et 1 autres.
