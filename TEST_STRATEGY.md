# Stratégie de tests

| Niveau | Outil | Emplacement | Couverture actuelle |
|---|---|---|---|
| Unitaires financiers | Vitest | tests/unit | Money (flottants refusés, arrondis, précision), TVA (HT↔TTC, négatifs, taux), répartition (conservation au centime, 50+ cas), périodes, résultat estimé (reproductibilité stricte, données manquantes, statuts) |
| Unitaires import | Vitest | tests/unit/sales-csv | Formats FR, BOM, alias, erreurs par ligne, doublons, cohérence HT/TTC, dates futures |
| Permissions | Vitest | tests/unit/permissions | Matrice des rôles, périmètre établissement |
| Intégration | Vitest + PostgreSQL | tests/integration | Isolation multi-tenant, doublons de fichier et de lignes, tout-ou-rien, immutabilité (triggers), suppression tracée, authentification et verrouillage |
| Bout en bout | Playwright | tests/e2e/smoke.mjs | Connexion, tableau de bord démo, import valide/invalide/doublon, saisie de charge avec erreurs, pages Connect/Admin/modules, thème, rôles lecture seule et gérant restreint, mobile 390 px |

Résultat au 27/11/2026 : 62/62 (unitaires + intégration), 11/11 scénarios e2e.
Depuis le 29/11/2026 (v0.80 prévue) : l'e2e tourne aussi en CI (job `e2e` de `.github/workflows/ci.yml`, base neuve, démonstration, build de production ; 51/51 scénarios en local dans les mêmes conditions). Garde-fous testés : `tests/unit/registries.test.ts` (liens et 7 statuts des modules, source et date de chaque intégration), `tests/unit/demo-seed-guard.test.ts` et `tests/integration/demo-seed-guard.test.ts` (refus de la démonstration en production), `tests/integration/employee-exit.test.ts` (accès et code PIN retirés à la sortie d'un salarié).

## Règles
- Base de test dédiée (`TEST_DATABASE_URL` doit contenir « test » ; réinitialisée à chaque exécution).
- Données de test fictives et explicites ; jamais de données réelles.
- Tout bug corrigé reçoit un test de non-régression.

## À ajouter
Tests de concurrence (imports simultanés), charge, sauvegarde/restauration, sécurité (en-têtes, CSRF), accessibilité automatisée (axe), CI GitHub Actions.

Depuis le 30/11/2026 (ADR-113) : en CI, Vitest tourne en 4 morceaux parallèles (`pnpm exec vitest run --shard=n/4`), chacun sur sa base ; `verify` est la synthèse. `resetTestDatabase()` ne rejoue les migrations que si leur empreinte (fichiers SQL + journal) a changé, sinon vide les tables et recopie les référentiels posés par les migrations (schéma `_test_baseline`). Une nouvelle migration qui insère des données est donc prise en compte sans rien faire. `pnpm audit --prod --audit-level high` bloque une faille élevée ou critique dans les dépendances de production.
