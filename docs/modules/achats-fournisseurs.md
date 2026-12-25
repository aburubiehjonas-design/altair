# Achats et fournisseurs (lot 2, v0.5.0)

## Écrans
- `/fournisseurs` : liste (archivés masqués par défaut), création ; `/fournisseurs/[id]` : fiche modifiable, archivage, pièces du fournisseur.
- `/achats` : synthèse de la période (achats HT, alimentaires, boissons, nombre de pièces), par fournisseur et catégorie, liste des pièces.
- `/achats/factures/nouvelle` : saisie d'une facture ou d'un avoir ; `/achats/factures/[id]` : détail, écart avec le TTC imprimé, annulation.
- `/achats/commandes` : bons de commande (brouillon, envoyée, confirmée, réceptionnée, annulée), retards ; `/achats/commandes/[id]` : préparation avec quantités proposées, suivi, réception, lien « Saisir la facture » ; `/achats/commandes/[id]/bon` : bon imprimable (v0.8.0, FINANCIAL_RULES §12).
- `/achats/avoirs` : demandes d'avoir (à envoyer, envoyée, avoir reçu, refusée, annulée), montant en attente ; `/achats/avoirs/nouvelle` (`?commande=`, `?facture=`) ; `/achats/avoirs/[id]` : suivi, e-mail prérempli, « Saisir l'avoir reçu » ; `/achats/avoirs/[id]/imprimer` (v0.9.0, FINANCIAL_RULES §13).
- `/achats/prix` et `/achats/prix/[itemId]` : historique des prix unitaires HT.

## Règles
Voir FINANCIAL_RULES §9. Services : `src/lib/services/purchasing/purchases.ts` (factures), `purchases-fournisseurs.ts`, `purchases-analyse.ts` (permission, `organization_id`, `requireEstablishment`, `writeAudit`).

## Permissions
| Rôle | Consulter | Saisir / fournisseurs | Annuler |
|---|---|---|---|
| Propriétaire, administrateur, directeur, comptable | ✓ | ✓ | ✓ |
| Gérant, chef de cuisine | ✓ | ✓ | — |
| Lecture seule | ✓ | — | — |

## Critères d'acceptation (vérifiés par les tests)
- Totaux exacts au centime, TVA par taux ; une pièce ne peut pas être modifiée en base.
- Doublon de numéro chez un même fournisseur refusé (hors pièces annulées) ; un avoir peut reprendre le numéro de la facture.
- Aucune donnée d'une autre organisation ou d'un établissement hors périmètre n'est accessible.
- Les pièces non annulées alimentent le résultat estimé.
