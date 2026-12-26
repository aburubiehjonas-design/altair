# RH : salariés & contrats

Fiches salariés, contrats et avenants, documents, DPAE, entretiens, fin de mois pour la comptable, contrôle URSSAF.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/equipe`, `/equipe/[id]`, `/equipe/competences`, `/equipe/conges`, `/equipe/conges/[id]`, `/equipe/demandes`, `/equipe/emails`, `/equipe/employeur`, `/equipe/entretiens`, `/equipe/formations`, `/equipe/importer`, `/equipe/integration`, `/equipe/nouveau`, `/equipe/recrutement`, `/rh`, `/rh/absences`, `/rh/acomptes`, `/rh/bande-heures`, `/rh/bulletins`, `/rh/bulletins/[id]`, `/rh/conges`, `/rh/controle`, `/rh/duerp`, `/rh/entretiens`, `/rh/entretiens/[id]`, `/rh/fin-de-mois`, `/rh/masse-salariale`, `/rh/objectifs`, `/rh/presence`

## Services

`src/lib/services/team/dpae.ts`, `src/lib/services/team/employee-space.ts` (fiche), `employee-mon-planning.ts`, `employee-fichiers.ts`, `employee-demandes.ts`, `employee-acces.ts`, `employee-invitations.ts`, `src/lib/services/team/hr-documents.ts`, `src/lib/services/team/team-development.ts`, `src/lib/services/team/team.ts`, `src/lib/services/team/team-commun.ts`, `src/lib/services/team/team-contrats.ts`, `src/lib/services/team/team-depart.ts`, `src/lib/services/team/team-lecture.ts`

## Tables

Écrites : `absence_requests`, `account_invites`, `candidates`, `companies`, `employee_contracts`, `employee_files`, `employee_reviews`, `employee_trainings`, `employees`, `establishments`, `file_downloads`, `job_openings`, `membership_establishments`, `memberships`, `onboarding_items`, `onboarding_steps`, `sessions`, `skills`, `users`.

Lues : `audit_log`, `clock_events`, `clock_pins`, `employee_signatures`, `employee_skills`, `employer_signatures`, `organizations`, `planning_absences`, `planning_day_notes`, `planning_notices`, `planning_weeks`, `privacy_requests`, `shifts`, `signature_requests`.

## Règles

- Les avenants forment une chaîne datée (`employee_contracts.amends_id`), sans chevauchement de dates.
- Un contrat signé n'est plus modifiable ; une correction sur un mois clôturé est refusée (`assertEmployeePeriodOpen`) ; chaque correction est tracée avec son motif dans `audit_log`.
- Une fiche salarié ne se supprime pas tant qu'elle a un contrat, un pointage ou un document (`employeeDeletionBlockers`).
- ALTAIR ne fait pas la paie : l'export sert à la comptable pour produire les bulletins.

## Tests

90 fichiers de test importent ce module, dont : `tests/integration/rh-inspection.test.ts`, `tests/integration/rh-lot2.test.ts`, `tests/integration/rh-payroll.test.ts`, `tests/integration/rh-suivi.test.ts`, `tests/integration/acomptes-repas-export.test.ts`, `tests/integration/admin-lot3.test.ts`, `tests/integration/assistant.test.ts`, `tests/integration/automation-triggers.test.ts`, `tests/integration/bande-heures.test.ts`, `tests/integration/bulletins-depot.test.ts`, `tests/integration/challenges.test.ts`, `tests/integration/clock-qr.test.ts`, `tests/integration/clock.test.ts`, `tests/integration/closing-report.test.ts`, `tests/integration/clotures.test.ts` et 75 autres.
