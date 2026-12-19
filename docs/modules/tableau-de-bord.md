# Tableau de bord & alertes

Accueil « À faire » par priorité (Urgent, Cette semaine, Quand vous avez le temps), tableau de bord en tuiles et page des alertes de tous les modules.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/`, `/alertes`, `/tableau-de-bord`

## Services

`src/lib/services/core/alerts.ts`

## Tables

Écrites : aucune (lecture seule).

Lues : —.

## Règles

- Une alerte vient toujours d'un module (calcul dans `src/lib/services/core/alerts.ts`, `listAlerts`) : le tableau de bord ne stocke rien lui-même.
- Un chiffre absent s'affiche « Donnée manquante », jamais 0 (règle générale des `Figure`).

## Tests

18 fichiers de test importent ce module, dont : `tests/integration/alerts.test.ts`, `tests/integration/business-docs.test.ts`, `tests/integration/cash-position.test.ts`, `tests/integration/compliance.test.ts`, `tests/integration/feedback.test.ts`, `tests/integration/haccp-auto.test.ts`, `tests/integration/maintenance-repairs.test.ts`, `tests/integration/masse-salariale.test.ts`, `tests/integration/minimum-wage.test.ts`, `tests/integration/registres-administration.test.ts`, `tests/integration/reputation-rules.test.ts`, `tests/integration/reputation.test.ts`, `tests/integration/stocks-fiches-suite.test.ts`, `tests/integration/supplier-control.test.ts`, `tests/integration/theoretical-stock.test.ts` et 3 autres.
