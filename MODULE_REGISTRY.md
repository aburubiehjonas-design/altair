# Registre des modules

Source de vérité applicative : `src/lib/modules/registry.ts` (affiché dans la barre latérale avec la phase prévue).
Statuts : **Partiel** = fondation utilisable ; **Non commencé** = page d'information uniquement, aucune action.

| Module | § spec | Phase | Statut | Contenu actuel |
|---|---|---|---|---|
| Accueil / Dashboard | 9 | 1 | Partiel | Centre de commande traçable, filtres période/établissement/groupe |
| Finance (résultat) | 10 | 2 | Partiel | Résultat opérationnel estimé, ratios |
| Charges | 10 | 2 | Partiel | Saisie, suppression tracée |
| Ventes | 13 | 2 | Partiel | Import CSV ALTAIR v1, historique des lots |
| Groupe / Administration | 37 | 1 | Partiel | Sociétés, participations, établissements, membres (lecture), audit |
| Intégrations (Connect) | 38 | 1 | Partiel | Registre et états réels |
| Intelligence | 8 | 9 | Non commencé | |
| Comptabilité (Pennylane) | 11 | 2 | Non commencé | Bloqué par vérification d'accès API |
| Banque | 12 | 2 | Non commencé | Dépend de Pennylane |
| Achats, Fournisseurs, Stocks, Menus | 14–16 | 3 | Non commencé | |
| RH, Planning, Pointeuse | 17–19 | 4 | Non commencé | |
| HACCP, Tâches, Maintenance | 20–22 | 5 | Non commencé | |
| Gmail, Commercial, Devis, Documents, Automatisations | 30–35 | 6 | Non commencé | |
| Réservations, Plan de salle, Clientèle (+ Voice) | 27–29 | 7 | Non commencé | |
| Marketing, Studio, Réseaux sociaux, Réputation | 23–26 | 8 | Non commencé | |
| Rapports | 34 | 9 | Non commencé | |
| Investissements | 36 | 10 | Non commencé | |

Les spécifications détaillées sont dans `docs/modules/`.
