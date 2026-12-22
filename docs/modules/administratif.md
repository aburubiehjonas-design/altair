# Administratif

Les papiers du restaurant, un dossier prêt par contrôle, l'affichage obligatoire (v0.797), l'annuaire et les fiches de poste (v0.801).

## Écrans

`/administratif`, `/administratif/controles`, `/administratif/controles/[code]`, `/administratif/documents`, `/administratif/affichage`, `/administratif/annuaire`, `/administratif/postes`, et côté contrôleur `/controle`

## Services

`src/lib/services/administratif/administratif-board.ts`, `src/lib/services/administratif/administratif-documents.ts`, `src/lib/services/administratif/administratif-dossier.ts`, `src/lib/services/administratif/administratif-share.ts`, `src/lib/services/administratif/administratif-activity.ts`, `src/lib/services/administratif/administratif-annuaire.ts`, `src/lib/services/administratif/administratif-postes.ts` ; catalogue pur `src/lib/administratif/catalogue.ts`

## Tables

Écrites : `business_documents`, `establishments` (activité), `inspection_shares`, `directory_contacts`, `job_sheets`, `signature_requests`.

## Règles

- Un papier a une seule source : `haccp`, `rh` et `affichage` sont lus en direct dans leur module et refusent un dépôt ; `document` vient de `business_documents`. Sans le module HACCP ou RH, le papier se dépose.
- Le contrôleur ne voit que les pièces disponibles, jamais ce qui manque ; les droits actuels de l'auteur du lien sont revérifiés à chaque ouverture.
- Les bulletins de paie ne partent qu'après accord à l'écran.
- Les listes de papiers sont des listes de travail à faire valider par un professionnel (K-781).
- Annuaire : seuls les prestataires sont stockés ; fournisseurs et dératisation lus dans leur module.
- Fiche de poste : rattachée à l'intitulé du contrat, une signature ne vaut que pour la version signée (K-801).

## Tests

`tests/unit/administratif.test.ts`, `tests/integration/administratif.test.ts`, `tests/unit/administratif-annuaire-postes.test.ts`, `tests/integration/administratif-annuaire-postes.test.ts`
