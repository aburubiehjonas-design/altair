# Stratégie de tests

| Niveau | Outil | Emplacement | Couverture actuelle |
|---|---|---|---|
| Unitaires financiers | Vitest | tests/unit | Money (flottants refusés, arrondis, précision), TVA (HT↔TTC, négatifs, taux), répartition (conservation au centime, 50+ cas), périodes, résultat estimé (reproductibilité stricte, données manquantes, statuts) |
| Unitaires import | Vitest | tests/unit/sales-csv | Formats FR, BOM, alias, erreurs par ligne, doublons, cohérence HT/TTC, dates futures |
| Permissions | Vitest | tests/unit/permissions | Matrice des rôles, périmètre établissement |
| Intégration | Vitest + PostgreSQL | tests/integration | Isolation multi-tenant, doublons de fichier et de lignes, tout-ou-rien, immutabilité (triggers), suppression tracée, authentification et verrouillage |
| Bout en bout | Playwright | tests/e2e/smoke.mjs | Connexion, tableau de bord démo, import valide/invalide/doublon, saisie de charge avec erreurs, pages Connect/Admin/modules, thème, rôles lecture seule et gérant restreint, mobile 390 px |

Résultat au 27/11/2026 : 62/62 (unitaires + intégration), 11/11 scénarios e2e.

## Règles
- Base de test dédiée (`TEST_DATABASE_URL` doit contenir « test » ; réinitialisée à chaque exécution).
- Données de test fictives et explicites ; jamais de données réelles.
- Tout bug corrigé reçoit un test de non-régression.

## À ajouter
Tests de concurrence (imports simultanés), charge, sauvegarde/restauration, sécurité (en-têtes, CSRF), accessibilité automatisée (axe), CI GitHub Actions.
