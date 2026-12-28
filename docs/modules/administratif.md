# Administratif

Les papiers du restaurant, un dossier prêt par contrôle, l'affichage obligatoire (v0.797), l'annuaire et les fiches de poste (v0.801), les étapes de vente et leur QCM (v0.804), l'objectif du mois et ses analyses (v0.805).

## Écrans

`/administratif`, `/administratif/controles`, `/administratif/controles/[code]`, `/administratif/documents`, `/administratif/affichage`, `/administratif/securite`, `/administratif/pannes`, `/administratif/annuaire`, `/administratif/postes`, `/administratif/ventes` (`/qcm`, `/resultats`), `/administratif/objectif` (`/semaine`, `/bilan`), côté salarié `/mon-planning/qcm`, et côté contrôleur `/controle`

## Services

`src/lib/services/administratif/administratif-board.ts`, `src/lib/services/administratif/administratif-documents.ts`, `src/lib/services/administratif/administratif-dossier.ts`, `src/lib/services/administratif/administratif-share.ts`, `src/lib/services/administratif/administratif-activity.ts`, `src/lib/services/administratif/administratif-annuaire.ts`, `src/lib/services/administratif/administratif-securite.ts`, `src/lib/services/administratif/administratif-entretien.ts`, `src/lib/services/administratif/administratif-registre.ts`, `src/lib/services/administratif/administratif-registre-accidents.ts`, `src/lib/services/administratif/administratif-registre-commun.ts`, `src/lib/services/administratif/administratif-registre-equipements.ts`, `src/lib/services/administratif/administratif-registre-pdf.ts`, `src/lib/services/administratif/administratif-postes.ts`, `src/lib/services/administratif/administratif-ventes.ts`, `src/lib/services/administratif/administratif-qcm.ts`, `src/lib/services/administratif/administratif-objectifs.ts`, `src/lib/services/administratif/administratif-objectifs-envois.ts`, `src/lib/services/administratif/administratif-lecture.ts`, `src/lib/services/administratif/administratif-rappels.ts`, `src/lib/services/administratif/administratif-ensemble.ts`, `src/lib/services/administratif/administratif-paie.ts`, `src/lib/services/administratif/administratif-achats.ts`, `src/lib/services/administratif/administratif-contenu.ts` ; catalogue pur `src/lib/administratif/catalogue.ts`

## Tables

Écrites : `business_documents`, `establishments` (activité), `inspection_shares`, `directory_contacts`, `register_entries`, `safety_devices`, `accident_records`, `job_sheets`, `signature_requests`, `sales_guides`, `sales_quizzes`, `sales_quiz_answers`, `monthly_budgets` (objectif), `planning_day_budgets` (reprise), `objective_sendings`.

## Règles

- Un papier a une seule source : `haccp`, `rh` et `affichage` sont lus en direct dans leur module et refusent un dépôt ; `document` vient de `business_documents`. Sans le module HACCP ou RH, le papier se dépose.
- Le contrôleur ne voit que les pièces disponibles, jamais ce qui manque ; les droits actuels de l'auteur du lien sont revérifiés à chaque ouverture.
- Les bulletins de paie ne partent qu'après accord à l'écran.
- Les listes de papiers sont des listes de travail à faire valider par un professionnel (K-781).
- Contrôles de sécurité : sans date d'expiration, un rapport de plus d'un an passe « à vérifier » ; rappels à l'accueil et dans la cloche par `administratif-securite.ts` (v0.943, ADR-406).
- Contrôles, pièces « Registre de sécurité » et « DUERP » : « à vérifier » tant qu'un contrôle est à refaire ou à reprendre, ou que le DUERP a changé depuis sa dernière version (v0.1068).
- Réparation annulée : la panne qu'elle avait close est rouverte, sauf si une autre intervention compte encore (`reopenIfRepairedBy`, v0.1068).
- Pannes, devis et entretiens en retard : rappels à l'accueil et dans la cloche par `administratif-entretien.ts` (tour 5 du chantier 06).
- Échéances à prévoir : 30 jours avant à l'accueil, 14 jours avant dans la cloche, pour le registre et l'entretien (v0.1090).
- Annuaire : seuls les prestataires sont stockés ; fournisseurs et dératisation lus dans leur module.
- Fiche de poste : rattachée à l'intitulé du contrat, une signature ne vaut que pour la version signée (K-801).
- QCM : tirage sans IA depuis les étapes, en service seulement, après signature de la note d'information ; notes vues par le salarié et la direction, effacées après 12 mois (ADR-387, K-802).
- Objectif : une seule saisie (TTC), le reste se calcule à la lecture ; la journée en cours n'est jamais comparée ; envois coupés par défaut (ADR-388, K-805).

## Tests

`tests/unit/administratif.test.ts`, `tests/integration/administratif.test.ts`, `tests/unit/administratif-annuaire-postes.test.ts`, `tests/integration/administratif-annuaire-postes.test.ts`, `tests/unit/administratif-ventes-qcm.test.ts`, `tests/integration/administratif-ventes-qcm.test.ts`, `tests/unit/administratif-objectif.test.ts`, `tests/integration/administratif-objectif.test.ts`, `tests/integration/administratif-securite.test.ts`, `tests/integration/administratif-registre.test.ts`, `tests/integration/administratif-entretien.test.ts`
