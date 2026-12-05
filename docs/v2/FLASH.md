# Flash — cahier des charges V2 §14 à §18

État au 4 décembre 2026 (v0.191.0). Code : `src/lib/flash/rules.ts` (règles pures), `src/lib/services/flash.ts`
(service), pages `/flash`, `/flash/[kind]`, `/flash/reglages`. Tests : `tests/integration/flash.test.ts`.

## Ce qui est livré

| Flash | Heure par défaut | Champs automatiques | Saisie du manager | Photos |
|---|---|---|---|---|
| Let's Start | 08:00 | restaurant, date, manager connecté, responsable au planning, objectif CA HT et TTC du jour, objectif MS du mois, MS prévisionnelle du jour, météo (non disponible) | objectif MS du jour (proposition à valider ; valeur différente = droit budget), commentaire facultatif | feuille de match *, présentation extérieure *, autre |
| Avant midi | 12:00 | restaurant, date, manager, CA TTC de 7 h à 12 h (plage réglable) | plat du jour et prix (facultatifs), commentaire | ardoise *, feuille de caisse (option) |
| Flash 16h | 16:00 | CA midi TTC, couverts, TM TTC, CM TTC, groupes TTC, participants des groupes, Go City (masquable), objectif et % atteint (option), CA midi N-1 (option) | commentaire * | — |
| Fermeture | 23:30 | — | — | — |

\* obligatoire pour valider. Le Flash fermeture attend la suite du cahier des charges (§18 et suivants) : la carte
mène en attendant à l'aperçu du Flash de fermeture (`/rapports/fermeture/flash`).

## Définition des indicateurs

| Indicateur | Source | Périmètre | Formule | Groupes | Annulations, offerts | Période |
|---|---|---|---|---|---|---|
| Objectif CA HT du jour | Budget mensuel | établissement | objectif HT du mois ÷ jours du mois (prorata linéaire) | — | — | jour |
| Objectif CA TTC du jour | Budget + ventes importées | établissement | objectif HT du jour × CA TTC ÷ CA HT des 28 jours précédents | — | — | jour |
| Objectif MS du mois | Budget mensuel | établissement | labor cost % du mois (non proratisé) | — | — | mois |
| MS prévisionnelle du jour | Planning, contrats, pointage | établissement | masse salariale chargée estimée (moteur du résultat estimé) | — | — | jour |
| CA TTC Avant midi | Ventes importées (format v2, colonne heure) | lignes vendues de 07:00 à 12:00 | Σ montant TTC | compris | montants nets du fichier | jour |
| CA midi TTC | Ventes importées | colonne service = « Midi », sinon heure de 11:00 à 16:00 | Σ montant TTC | compris, jamais ajoutés | nets (remises déduites, offerts à 0) | jour |
| Couverts | Ventes importées | midi | Σ couverts des lignes | compris | — | jour |
| TM TTC | Ventes importées | midi | CA midi TTC ÷ tickets distincts | compris | — | jour |
| CM TTC | Ventes importées | midi | CA midi TTC ÷ couverts | compris | — | jour |
| Groupes TTC | Ventes importées | tickets du midi dont table, catégorie ou produit contient le mot réglé | Σ TTC de ces tickets (sous-total du CA midi) | — | — | jour |
| Groupes (participants) | Réservations | midi, ≥ N couverts (10 par défaut), hors annulées et absents | Σ couverts | — | exclues | jour |
| Go City | Ventes importées | midi, produit/catégorie ou mode de paiement contenant le mot réglé | quantité des articles + couverts des tickets payés ainsi | — | — | jour |

**À confirmer avec Cashpad** (rendez-vous du 4 décembre) : définitions exactes du ticket moyen et du couvert moyen,
présence des groupes dans les couverts et le CA, colonne de service et heure dans l'export. L'exemple de la capture
Flash 16h (5 189 € pour 77 couverts, TM 47,17 €, CM 51,15 €) ne correspond pas à « CA ÷ couverts » (67,39 €) :
la caisse emploie une autre définition, à vérifier avant d'aligner ALTAIR.

## Règles

- Une donnée absente reste « Donnée manquante » avec son motif, jamais 0. La saisie de secours n'apparaît que si la
  valeur automatique manque, et elle est marquée « Saisie ». Les valeurs des captures ne servent jamais de valeur.
- Validation : tous les éléments obligatoires présents. L'instantané (valeurs, provenance, message, photos) est figé.
- Partage : manuel (copier, ou WhatsApp ouvert avec le message). Aucun envoi WhatsApp automatique sans accord de
  Jonas et sans API vérifiée (registre des intégrations).
- Réouverture : motif obligatoire, version +1, ancienne version au journal d'audit.
- Droits : `flash.view` (direction, responsable, comptable, contrôleur, lecture seule) ; `flash.record` (direction,
  responsable) ; montants seulement avec `finance.view` et `sales.view` ; réglages avec `structure.manage`.

## Suite prévue

1. Flash fermeture (§18) dès réception du texte et des captures ; signalement maintenance via
   `reportMaintenanceFromFlash` (fil « Suivre maintenance et températures connectées »).
2. Plat du jour repris d'ALTAIR quand il y sera enregistré ; météo du jour quand une source sera choisie.
3. Rappel au responsable quand un Flash est en retard ; widget « Flash à envoyer » du dashboard.
