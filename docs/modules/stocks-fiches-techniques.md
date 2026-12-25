# Stocks et fiches techniques (lot 3, v0.6.0)

## Écrans
- `/stocks` : consommation réelle entre deux inventaires validés (par catégorie), création d'un inventaire, historique.
- `/stocks/[id]` : comptage d'un brouillon (articles groupés par catégorie, dernier prix affiché), enregistrement, validation, suppression du brouillon ; lignes valorisées d'un inventaire validé.
- `/menus` : fiches actives ou archivées avec coût par portion, prix TTC, food cost, coefficient, marge.
- `/menus/nouvelle` et `/menus/[id]` : saisie avec aperçu en direct, détail du coût par ingrédient (fournisseur et date du prix), archivage.

## Règles
Voir FINANCIAL_RULES §10. Services : `src/lib/services/purchasing/stock.ts` (inventaires) et `src/lib/services/purchasing/recipes.ts` (fiches techniques, v0.621) (permission, `organization_id`, `requireEstablishment` pour les inventaires, `writeAudit`).
Un inventaire validé ne peut plus être modifié ni supprimé, y compris directement en base (triggers de la migration 0004).

## Permissions
| Rôle | Consulter | Inventorier / fiches |
|---|---|---|
| Propriétaire, administrateur, directeur, gérant, chef de cuisine | ✓ | ✓ |
| Comptable, lecture seule | ✓ | — |

## Critères d'acceptation (vérifiés par les tests)
- Valorisation au dernier prix ≤ date du comptage ; validation refusée si un prix manque ; un seul inventaire validé par établissement et par jour.
- Consommation = initial + factures − avoirs − final, pièces annulées et autres établissements exclus.
- Coût de fiche exact avec conversions g/kg et cl/L ; un prix manquant donne « Donnée manquante ».
- Aucune donnée d'une autre organisation ou d'un établissement hors périmètre n'est accessible.

## Étape 1 du lot 3 bis (v0.7.0) : produits, stock en continu, pertes
- `/stocks` : stock en continu par établissement (FINANCIAL_RULES §11), filtres, export CSV (`/stocks/export?e=`, cellules neutralisées contre l'injection de formules).
- `/stocks/produits/nouveau`, `/stocks/produits/[id]` : fiche produit, seuils, mouvements, perte rapide, archivage.
- `/stocks/seuils` : mise à jour en masse des seuils ; `/stocks/pertes` : déclaration, synthèse, annulation.
- Service : `src/lib/services/purchasing/stocks-pertes.ts`. Une perte est immuable (trigger `stock_losses_cancel_only`), seule l'annulation est permise.
