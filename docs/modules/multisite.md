# Multisite & groupe

Sociétés, établissements, groupes d'établissements, résumé et flux entre sociétés.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/groupe`, `/groupe/flux`, `/groupe/resume`, `/groupes`, `/groupes/[id]`

## Services

`src/lib/services/account/company-autofill.ts`, `src/lib/services/account/company-deletion.ts`, `src/lib/services/account/establishment-comparison.ts`, `src/lib/services/account/establishment-deletion.ts`, `src/lib/services/account/establishment-groups.ts`, `src/lib/services/account/structure-deletion-rights.ts`, `src/lib/services/account/structure.ts`

## Tables

Écrites : `account_invites`, `companies`, `company_holdings`, `establishment_group_establishments`, `establishment_group_managers`, `establishment_groups`, `establishments`, `membership_establishments`, `memberships`, `sessions`, `users`.

Lues : `notification_preferences`, `organizations`, `purchase_orders`, `purchasing_weekly_digests`, `stock_losses`.

## Règles

- Une organisation regroupe sociétés et établissements ; chaque table d'un restaurant porte `organization_id` et est isolée par la RLS (ADR-180).
- Seul l'administrateur de la plateforme relie ou délie des établissements en groupe ; un salarié peut être transféré dans son groupe.

## Tests

281 fichiers de test importent ce module, dont : `tests/integration/abonnements.test.ts`, `tests/integration/accounting-balance.test.ts`, `tests/integration/accounts-setup.test.ts`, `tests/integration/achats-audit-lot2.test.ts`, `tests/integration/achats-audit-lot3.test.ts`, `tests/integration/achats-brouillons-accueil.test.ts`, `tests/integration/achats-commande-email.test.ts`, `tests/integration/achats-lot2.test.ts`, `tests/integration/achats-lot3.test.ts`, `tests/integration/achats-module.test.ts`, `tests/integration/achats-volume.test.ts`, `tests/integration/acomptes-repas-export.test.ts`, `tests/integration/admin-lot3.test.ts`, `tests/integration/ai-actions.test.ts`, `tests/integration/ai-price-change.test.ts` et 266 autres.
