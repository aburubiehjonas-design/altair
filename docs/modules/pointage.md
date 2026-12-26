# Pointage

Borne de pointage (tablette), pointage par téléphone, émargement, codes et appareils.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/pointeuse`, `/pointeuse/appareils`, `/pointeuse/borne`, `/pointeuse/codes`, `/pointeuse/emargement`, `/pointeuse/paie`, `/pointeuse/reglages`, `/pointeuse/semaine`, `/pointeuse/telephone`

## Services

`src/lib/services/team/clock.ts`, `src/lib/services/team/clock-commun.ts`, `src/lib/services/team/clock-preuves.ts`, `src/lib/services/team/clock-qr.ts`, `src/lib/services/team/clock-hors-ligne.ts`, `src/lib/services/team/clock-tableaux.ts`, `src/lib/services/team/clock-corrections.ts`, `src/lib/services/team/clock-validation.ts`, `src/lib/services/team/clock-telephone.ts`

## Tables

Écrites : `clock_event_photos`, `clock_event_signatures`, `clock_events`, `clock_qr_settings`.

Lues : `employees`, `establishments`, `shifts`, `users`.

## Règles

- Un pointage ne se supprime jamais (déclencheur `clock_events_guard`) ; une correction est une nouvelle ligne tracée.
- Photo prise au hasard une fois sur cinq à la borne (ADR-317), signature à l'émargement ; photos et signatures gardées 31 jours.

## Tests

16 fichiers de test importent ce module, dont : `tests/integration/automation-triggers.test.ts`, `tests/integration/clock-qr.test.ts`, `tests/integration/clock.test.ts`, `tests/integration/clotures.test.ts`, `tests/integration/emargement.test.ts`, `tests/integration/employee-exit.test.ts`, `tests/integration/masse-salariale.test.ts`, `tests/integration/payroll-tracking.test.ts`, `tests/integration/payroll.test.ts`, `tests/integration/presence-sheet.test.ts`, `tests/integration/punch-proof-purge.test.ts`, `tests/integration/rh-lot2.test.ts`, `tests/integration/staff-app.test.ts`, `tests/integration/tablets.test.ts`, `tests/unit/payroll-cost.test.ts` et 1 autres.
