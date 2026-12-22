# Administratif

Les papiers du restaurant, un dossier prêt par contrôle, l'affichage obligatoire (v0.797).

## Écrans

`/administratif`, `/administratif/controles`, `/administratif/controles/[code]`, `/administratif/documents`, `/administratif/affichage`, et côté contrôleur `/controle`

## Services

`src/lib/services/administratif/administratif-board.ts`, `src/lib/services/administratif/administratif-documents.ts`, `src/lib/services/administratif/administratif-dossier.ts`, `src/lib/services/administratif/administratif-share.ts`, `src/lib/services/administratif/administratif-activity.ts` ; catalogue pur `src/lib/administratif/catalogue.ts`

## Tables

Écrites : `business_documents`, `establishments` (activité), `inspection_shares`.

## Règles

- Un papier a une seule source : `haccp`, `rh` et `affichage` sont lus en direct dans leur module et refusent un dépôt ; `document` vient de `business_documents`. Sans le module HACCP ou RH, le papier se dépose.
- Le contrôleur ne voit que les pièces disponibles, jamais ce qui manque ; les droits actuels de l'auteur du lien sont revérifiés à chaque ouverture.
- Les bulletins de paie ne partent qu'après accord à l'écran.
- Les listes de papiers sont des listes de travail à faire valider par un professionnel (K-781).

## Tests

`tests/unit/administratif.test.ts`, `tests/integration/administratif.test.ts`
