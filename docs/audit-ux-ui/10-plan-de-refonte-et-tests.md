# Plan de refonte progressif, efforts et tests

Règles : un lot à la fois ; chaque lot sur sa branche, PR en brouillon, captures avant/après, feu vert du porteur par carte, version donnée par le coordinateur au moment de la fusion. Aucun lot ne modifie les calculs financiers, les permissions, l'isolation des organisations, les données historiques, les migrations, les journaux d'audit ou les règles métier. Aucune fonctionnalité supprimée ; les anciennes adresses restent ouvertes.

## 1. Améliorations rapides à fort impact (≤ 0,5 j chacune)
UX-02 barre du bas par module · UX-03 en-tête téléphone · UX-04 Accueil dans le menu · UX-14 zoom (si accepté) · UX-15 violations axe · UX-20 pluriels · UX-21 émojis · UX-23 filtres sans « Appliquer » · UX-29 menu du compte · UX-31 accueil Achats · UX-32 alertes planning · UX-37 h1.

## 2. Améliorations structurelles
UX-01 navigation unique · UX-10 restaurant choisi une fois · UX-11 échelle typographique · UX-12 tailles tactiles · UX-18 jetons + lint · UX-19 ConfirmDialog · UX-22 toasts · UX-25/26/27 écrans de terrain · UX-05/33/34/35 productivité.

## 3. Lots proposés
| Lot | Problèmes | Effort | Note visée | Risque | Dépendances |
|---|---|---|---|---|---|
| 1. Lisible et touchable | UX-11, 12, 13, 15, 16, 36, 37 | ≈ 3 j | 69 | moyen (retours à la ligne) | aucune |
| 2. Une seule navigation | UX-01, 02, 03, 04, 06, 07, 08, 09, 10, 29 | ≈ 5 j | 76 | moyen (e2e de navigation) | après lot 1 |
| 3. Design system verrouillé | UX-17, 18, 19, 20, 21, 22, 23, 24 | ≈ 4 j | 80 | moyen (nombreux fichiers) | **après le lot 4 « rangement » du fil code** ; lint avec son lot 1 |
| 4. Écrans de terrain au téléphone | UX-25, 26, 27, 28, 30, 31, 32, 38 | ≈ 4 j | 85 | faible à moyen (planning) | après lot 2 |
| 5. Plus vite pour les pros | UX-05 (si accepté), 33, 34, 35 | ≈ 3 j | 88 | faible | après lot 2 |
| Décision zoom | UX-14 | 0,25 j | +2 | faible | — |
Total ≈ 19 jours de développement estimés (hors attente des feux verts).

## 4. Tests à chaque lot
1. **Avant** : rejouer `outils/crawl.mjs` (279 pages × 3 tailles) et `outils/targets.mjs` → référence chiffrée + captures.
2. **Pendant** : `pnpm typecheck`, tests unitaires des règles pures ajoutées (navigation, plural, ordre de l'accueil), tests ciblés.
3. **Après** :
   - fonctionnel : `pnpm test` complet + `pnpm test:e2e` (parcours de bout en bout de la CI) ;
   - visuel : captures des 20 écrans clés aux 7 tailles, comparées avant/après ;
   - responsive : 0 débordement à 320/390/430/768/1024/1280/1920 ;
   - accessibilité : axe 0 violation serious/critical (hors meta-viewport si UX-14 refusé), cibles < 24 px = 0 au téléphone, texte < 12 px affichés = 0 ;
   - non-régression métier : mêmes chiffres au centime sur Mon argent, Bénéfice, Résultat, ratio matière, heures du planning (comparaison automatique du texte des KPI avant/après) ; tests d'isolation des organisations et de permissions inchangés et verts ;
   - accessibilité clavier : parcours Tab sur 5 écrans (accueil, HACCP, planning, commander, mon argent).
4. **Critères d'acceptation** : ceux de chaque fiche (07-problemes.md, champ 16).
5. **Documentation** : CHANGELOG, `src/lib/releases.ts`, KNOWN_ISSUES, DESIGN_SYSTEM.md, ce dossier (statut de chaque UX-xx).

## 5. Test utilisateur recommandé (gratuit, 30 min)
5 personnes du restaurant pilote (direction, manager, chef, serveur, plongeur), 6 tâches chronométrées avant le lot 2 et après le lot 4 : valider un nettoyage, relever les températures, trouver un salarié, publier la semaine, commander 2 produits, lire le bénéfice du mois. Mesurer temps, erreurs, hésitations. Remplace les « estimé » de cet audit par du « mesuré ».
