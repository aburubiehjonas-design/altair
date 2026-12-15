# Rapport exécutif — Audit UX/UI d'ALTAÏR (v0.462, 15/12/2026)

## En une phrase
ALTAÏR est **rapide, stable et métier** (aucun débordement d'écran sur 253 pages × 3 tailles, chargement < 0,3 s en 4G lente une fois l'application en cache, accueil « À faire » pertinent), mais il **se lit et se touche mal** (31 % des textes sous 12 px affichés à l'ordinateur, 65 % des boutons sous 44 px au téléphone) et **chaque module se parcourt d'une façon différente** (33 entrées de menu et 132 onglets, trois logiques de navigation).

## Note actuelle et note cible
| | Note |
|---|---|
| **Note globale actuelle** | **63 / 100** |
| Après lot 1 « Lisible et touchable » | ≈ 69 |
| Après lot 2 « Une seule navigation » | ≈ 76 |
| Après lot 3 « Design system verrouillé » | ≈ 80 |
| Après lot 4 « Écrans de terrain au téléphone » | ≈ 85 |
| Après lot 5 « Plus vite pour les pros » | ≈ 88 |
| + décision zoom (UX-14) | + 2 (≈ 90) |

Méthode et détail des 15 critères : [02-methode-et-notation.md](02-methode-et-notation.md). Notes par module : [06-modules.md](06-modules.md). Les notes cibles sont des estimations argumentées, pas des mesures ; elles ne seront confirmées qu'en remesurant avec les mêmes outils après chaque lot.

## Ce qui a été réellement vérifié
- Application lancée en local (build de production v0.462, base PostgreSQL fictive `is_demo`), **279 pages visibles parcourues** automatiquement à l'ordinateur (1440 px), au téléphone (390 px) et à la tablette (768 px) : temps, débordements, titres, cibles tactiles, tailles de texte, axe-core WCAG 2.2 AA, erreurs console. **253 pages ouvertes et mesurées**, 24 pages à identifiant sans lien trouvé, 2 adresses d'export (téléchargement).
- 19 écrans clés à 320, 430, 1024, 1280 et 1920 px ; 3 profils (propriétaire, gérant d'un seul café, lecture seule) ; vitesse en 4G lente simulée.
- Lecture du code du shell, de la navigation, des composants et des comptages du design system.
- **Non vérifié** (liste complète dans [11-couverture-et-limites.md](11-couverture-et-limites.md)) : vrais appareils iPhone/Android/iPad, tablettes appairées HACCP/pointeuse/commande, application Mon planning d'un salarié, lecteurs d'écran réels, production (altair.paris), 98 pages masquées, utilisateurs réels chronométrés.

## Les 5 constats qui comptent le plus
1. **Texte trop petit (UX-11, P1).** 629 `text-[11px]`, 44 `[10px]`, 12 `[9px]` ; le zoom de densité ordinateur (87,5 %) fait tomber 11 px à 9,6 px. Mesuré : 31 % des éléments de texte sous 12 px à l'ordinateur.
2. **Cibles tactiles trop petites (UX-12, UX-13, P1).** Au téléphone : 828 cibles sous 24 px (minimum légal WCAG 2.2 AA) et 4 631 sous 44 px sur 7 161. La tablette en paysage reçoit les tailles de la souris.
3. **Trois navigations différentes (UX-01, UX-02, P1).** HACCP : 1 entrée + 6 onglets + « Tout le HACCP » ; Achats : 9 entrées + onglets sur 2 niveaux ; Finance : entrées et onglets en double. Au téléphone, la barre du bas de Marketing propose « Résultat, Inventaire, Commandes » et « Menu » change de sens dans Achats.
4. **Zoom bloqué (UX-14, P1, décision du porteur).** Empêche la conformité WCAG AA ; recommandation : le rendre sur le site, le garder bloqué sur tablettes appairées et applis.
5. **Contexte et retours dispersés (UX-10, UX-22, UX-23).** Le restaurant se choisit dans chaque page ; 41 filtres attendent encore « Afficher/Appliquer » ; les confirmations ont 3 formes (dont 18 `confirm()` natifs).

## Points forts à garder
- **0 débordement horizontal** sur toutes les pages mesurées, à toutes les tailles (320 → 1920 px).
- **Rapide** : premier affichage 0,1–0,3 s en local et en 4G lente simulée, aucun décalage de mise en page (CLS 0) sur les 6 écrans mesurés.
- **Accueil « À faire »** par priorité et temps disponible : le bon modèle pour un directeur.
- **HACCP du jour** : une tâche, un gros bouton « C'est fait », enregistrement sticky en bas des relevés : bonne ergonomie de terrain.
- **États vides** soignés (352 `EmptyState`), « D'où vient ce chiffre ? », statut Estimation/Démo sur les chiffres (règle Figure respectée).
- Barre du bas par module déjà en place pour RH, Achats et Finance.

## Ce que je propose (aucune modification avant votre choix)
5 lots indépendants, à livrer un par un, chacun avec votre feu vert et une version donnée par le coordinateur :

| Lot | Contenu | Effort estimé | Problèmes |
|---|---|---|---|
| 1. Lisible et touchable | textes ≥ 12 px affichés, boutons 44–48 px au doigt, accessibilité restante, test nocturne | ≈ 3 j | UX-11, 12, 13, 15, 16, 36, 37 |
| 2. Une seule navigation | même règle dans les 5 modules, barre du bas par module, en-tête téléphone, Accueil, restaurant choisi une fois, menu du compte | ≈ 5 j | UX-01 à 04, 06 à 10, 29 |
| 3. Design system verrouillé | jetons, lint, confirmations, retours, filtres sans « Appliquer », pluriels, icônes | ≈ 4 j | UX-17 à 24 |
| 4. Écrans de terrain au téléphone | Équipe en cartes, planning jour, pages longues, accueil regroupé, alertes planning | ≈ 4 j | UX-25 à 28, 30 à 32, 38 |
| 5. Plus vite pour les pros | recherche Ctrl K (si vous l'acceptez), raccourcis, pages récentes, accueil selon l'heure | ≈ 3 j | UX-05, 33 à 35 |

Le lot 3 touche beaucoup de fichiers : il doit passer **après le lot 4 « rangement » du fil « code »** pour éviter les conflits. Aucun lot ne touche aux calculs, permissions, données, migrations ni règles métier.

## Décisions qui vous reviennent
- **Zoom (UX-14)** : le rendre au site, le garder bloqué sur tablettes et applis ?
- **Recherche (UX-05)** : vous l'aviez retirée le 05/12 ; la remettre en discret (loupe + Ctrl K) ?
