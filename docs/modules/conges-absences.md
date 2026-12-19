# Congés & absences

Demandes de congés et d'absences, compteurs de congés payés, ajustements.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/equipe/conges`, `/equipe/conges/[id]`, `/rh/conges`, `/rh/absences`, `/mon-planning/absences`

## Services

`src/lib/services/team/leave.ts`

## Tables

Écrites : `leave_adjustments`, `leave_settings`.

Lues : `clock_events`, `employee_contracts`, `employees`, `establishments`, `planning_absences`, `shifts`.

## Règles

- Les compteurs se recalculent à partir des contrats, des absences et des ajustements datés (`leave_adjustments`), jamais saisis comme un total.

## Tests

3 fichiers de test importent ce module, dont : `tests/unit/fiche-salarie-conges.test.ts`, `tests/integration/leave.test.ts`, `tests/unit/leave.test.ts`.
