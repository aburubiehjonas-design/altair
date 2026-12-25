# Planning

Planning de la semaine (grille, modèles, proposition automatique, bande d'heures, signatures) et application salarié « Mon planning ».

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/mon-planning`, `/mon-planning/absences`, `/mon-planning/acompte`, `/mon-planning/disponibilites`, `/mon-planning/documents`, `/mon-planning/documents/signer/[id]`, `/mon-planning/equipe`, `/mon-planning/equipe/annuaire`, `/mon-planning/heures`, `/mon-planning/moi`, `/mon-planning/pointer`, `/mon-planning/signature`, `/mon-planning/signer`, `/planning`, `/planning/bande-heures`, `/planning/modeles`, `/planning/proposition`, `/planning/signatures`

## Services

`src/lib/services/team/auto-planning.ts`, `src/lib/services/team/planning-commun.ts`, `src/lib/services/team/planning-cumuls.ts`, `src/lib/services/team/planning-export-mois.ts`, `src/lib/services/team/planning-impression.ts`, `src/lib/services/team/planning-notices.ts`, `src/lib/services/team/planning-rapide.ts`, `src/lib/services/team/planning-remplacant.ts`, `src/lib/services/team/planning-retablir.ts`, `src/lib/services/team/planning-semaine.ts`, `src/lib/services/team/planning-signatures.ts`, `src/lib/services/team/planning-strip.ts`, `src/lib/services/team/planning-validation.ts`, `src/lib/services/team/planning.ts`

## Tables

Écrites : `establishments`, `planning_absences`, `planning_day_notes`, `planning_weeks`, `shift_templates`, `shifts`.

Lues : `clock_events`, `employee_availabilities`, `employee_contracts`, `employee_signatures`, `employees`, `memberships`, `monthly_budgets`, `organizations`, `payroll_parameters`, `planning_day_budgets`, `planning_notices`, `planning_rest_prefills`, `planning_signature_requests`, `planning_signatures`, `sales_entries`, `users`.

## Règles

- Le responsable planifie librement : les alertes légales préviennent sans bloquer (choix du porteur du 08/12/2026), sauf la fin de contrat, qui bloque les shifts après sa date.
- Les heures d'un jour se choisissent par une seule règle (`src/lib/team/day-hours.ts`, `chooseDayMinutes`) partagée par la masse salariale, la feuille de présence et l'export comptable.
- Une semaine publiée est figée dans `planning_weeks` ; supprimer une fiche salarié supprime ses shifts en cascade (ARC-18).

## Tests

53 fichiers de test importent ce module, dont : `tests/integration/mon-planning-app.test.ts`, `tests/integration/planning-equipes.test.ts`, `tests/integration/planning-export-mois.test.ts`, `tests/integration/planning-export-signature.test.ts`, `tests/integration/planning-grille.test.ts`, `tests/integration/planning-rapide.test.ts`, `tests/integration/planning-repos-prerempli.test.ts`, `tests/integration/planning-signature-auto.test.ts`, `tests/integration/planning-strip.test.ts`, `tests/integration/planning.test.ts`, `tests/unit/auto-planning.test.ts`, `tests/unit/planning-legal.test.ts`, `tests/unit/planning.test.ts`, `tests/integration/acomptes-repas-export.test.ts`, `tests/integration/assistant.test.ts` et 38 autres.
