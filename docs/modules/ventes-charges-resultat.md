# Modules Ventes, Charges, Résultat estimé (§10, §13)
**Routes :** `/ventes`, `/ventes/modele`, `/finance/charges`, `/finance/resultat`.

## Parcours fonctionnel
1. Télécharger le modèle CSV, l'alimenter depuis l'export de caisse.
2. Importer : contrôles complets, rejet global avec liste des erreurs par ligne et colonne, ou import en une transaction.
3. Saisir les charges (HT, TVA, période, nature de la donnée).
4. Consulter le résultat estimé détaillé par catégorie, avec les catégories manquantes signalées.

## Critères d'acceptation (tous couverts par des tests)
- Fichier identique refusé ; ventes déjà importées refusées ; aucune insertion partielle.
- TTC = HT + TVA sur chaque ligne ; taux inconnus refusés ; dates inexistantes ou futures refusées.
- Suppression de charge : rôle autorisé, motif obligatoire, ligne conservée, audit écrit.
- Résultat reproductible à l'identique pour les mêmes entrées.
