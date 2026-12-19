# Fiches techniques

Fiches techniques (recettes), coût et marge par plat, allergènes, fabrication, mise en place, repas du personnel.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/menus`, `/menus/[id]`, `/menus/[id]/fabrication`, `/menus/allergenes`, `/menus/categories`, `/menus/correspondances`, `/menus/engineering`, `/menus/importer`, `/menus/mise-en-place`, `/menus/nouvelle`, `/menus/repas-personnel`

## Services

`src/lib/services/purchasing/stock.ts` (création, modification et coût des fiches), `src/lib/services/purchasing/recipe-categories.ts`, `src/lib/services/purchasing/recipe-import.ts`

## Tables

Écrites : `recipes`, `recipe_lines`, `recipe_versions` (par `stock.ts`).

Lues : `purchase_items`, `recipe_categories`.

## Règles

- La composition courante est dans `recipe_lines`, chaque version datée dans `recipe_versions` : un ancien coût se recalcule à sa date.
- Le coût d'un ingrédient se calcule à une date (factures, réceptions, transferts : `recipeCostItemsAtUnchecked`), avec des décimaux.
- Les unités se convertissent seulement dans la même grandeur (jamais kg ↔ L, ADR des fiches en litres).
- Le code de ce module est encore rangé dans `src/lib/services/purchasing/stock.ts` (ARC-23).

## Tests

6 fichiers de test importent ce module, dont : `tests/integration/recipe-categories.test.ts`, `tests/integration/recipe-import.test.ts`, `tests/unit/production-list.test.ts`, `tests/unit/recipe-categories.test.ts`, `tests/unit/recipe-file.test.ts`, `tests/unit/recipe-graph.test.ts`.
