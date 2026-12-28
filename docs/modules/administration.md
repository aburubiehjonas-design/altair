# Administration & Admin ALTAIR

Administration du compte (membres, droits, établissements, journal, conservation des données) et Admin ALTAIR pour le fondateur (clients, assistance, base de données, développeurs).

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/administration`, `/administration/connexions`, `/administration/donnees/conservation`, `/administration/etablissements/[id]`, `/administration/etablissements/[id]/supprimer`, `/administration/fermer`, `/administration/journal`, `/administration/membres`, `/administration/membres/[id]`, `/administration/modules`, `/administration/modules/reponses-avis`, `/administration/societes/[id]/supprimer`, `/plateforme`, `/plateforme/[id]`, `/plateforme/[id]/supprimer`, `/plateforme/achats`, `/plateforme/base-de-donnees`, `/plateforme/base-de-donnees/[table]`, `/plateforme/base-de-donnees/cube`, `/plateforme/base-de-donnees/qui-a-fait-quoi`, `/plateforme/base-de-donnees/sante`, `/plateforme/base-de-donnees/sources`, `/plateforme/contrats`, `/plateforme/developpeurs`, `/plateforme/groupes`, `/plateforme/groupes/[id]`, `/plateforme/phototheque`, `/plateforme/site`

## Services

`src/lib/services/account/members.ts`, `src/lib/services/account/members-commun.ts`, `src/lib/services/account/members-droits.ts`, `src/lib/services/account/members-invitations.ts`, `src/lib/services/account/members-transfert.ts`, `src/lib/services/platform/db-cube.ts`, `src/lib/services/platform/db-explorer.ts`, `src/lib/services/platform/db-guard.ts`, `src/lib/services/platform/db-speed.ts`, `src/lib/services/platform/platform-admin.ts`, `src/lib/services/platform/platform-catalog-common.ts`, `src/lib/services/platform/platform-catalog-suppliers.ts`, `src/lib/services/platform/catalogue-commun.ts`, `src/lib/services/platform/catalogue-comptes.ts`, `src/lib/services/platform/catalogue-copie.ts`, `src/lib/services/platform/catalogue-masquage.ts`, `src/lib/services/platform/catalogue-report.ts`, `src/lib/services/platform/platform-catalog.ts`, `src/lib/services/platform/platform-family-icons.ts`, `src/lib/services/platform/platform-price-list.ts`, `src/lib/services/platform/platform-settings.ts`, `src/lib/services/platform/platform.ts`, `src/lib/services/platform/supervision.ts`

## Tables

Écrites : `account_invites`, `catalog_price_changes`, `membership_establishments`, `memberships`, `organizations`, `platform_offer_assignments`, `platform_settings`, `platform_supplier_assignments`, `platform_supplier_hidden`, `sessions`, `supplier_offer_prices`, `users`.

Lues : `audit_log`, `companies`, `db_guard_runs`, `db_table_stats`, `email_outbox`, `establishment_group_establishments`, `establishment_groups`, `establishments`, `integration_connections`, `platform_catalog_items`, `platform_catalog_offers`, `platform_catalog_suppliers`, `platform_family_icons`, `platform_offer_account_prices`, `platform_offer_hidden`, `purchase_items`, `supplier_offers`, `suppliers`.

## Règles

- Chaque service vérifie un droit (`assertPermission`) et écrit `audit_log` (journal chaîné, ajout seul) ; un test d'architecture l'impose.
- L'assistance « Se connecter » dure 2 heures, s'affiche dans un bandeau et est journalisée, sans e-mail au client.
- Admin ALTAIR › Base de données lit en lecture seule et ne montre jamais les colonnes personnelles en clair.

## Tests

273 fichiers de test importent ce module, dont : `tests/integration/registres-administration.test.ts`, `tests/integration/abonnements.test.ts`, `tests/integration/account-login.test.ts`, `tests/integration/account.test.ts`, `tests/integration/accounting-balance.test.ts`, `tests/integration/accounts-setup.test.ts`, `tests/integration/achats-audit-lot2.test.ts`, `tests/integration/achats-commande-email.test.ts`, `tests/integration/achats-lot3.test.ts`, `tests/integration/achats-module.test.ts`, `tests/integration/acomptes-repas-export.test.ts`, `tests/integration/admin-lot3.test.ts`, `tests/integration/admin-mfa.test.ts`, `tests/integration/ai-actions.test.ts`, `tests/integration/ai-price-change.test.ts` et 258 autres.
