# Liste des problèmes, avec preuves (UX-01 à UX-38)

Audit UX/UI du 15/12/2026 sur v0.462. Chaque fiche donne les 17 champs demandés. Version tableur : [donnees/problemes.csv](donnees/problemes.csv).

**Répartition** : P0 0 · P1 5 · P2 19 · P3 12 · P4 2. Aucun P0 : rien ne bloque l'utilisation aujourd'hui ; les P1 freinent fortement les usages de terrain ou l'accessibilité.

« Mesuré » = obtenu par le parcours automatique ou un comptage ; « estimé » = raisonnement d'expert, à confirmer par un test utilisateur chronométré (plan dans 10-plan-de-refonte-et-tests.md).

Ce qui a déjà été traité par les audits de module (HACCP 14/12, RH 14/12, Achats 14/12, Finance 15/12) n'est pas repris ici ; les recoupements sont signalés.

## Classement par criticité

| ID | Prio | Lot | Module | Problème (court) |
|---|---|---|---|---|
| [UX-01](#ux-01) | P1 | 2 | Socle (navigation) | Trois modèles de navigation coexistent  |
| [UX-02](#ux-02) | P1 | 2 | Socle (téléphone) | La barre du bas a une logique différente selon le module  |
| [UX-11](#ux-11) | P1 | 1 | Design system | Trop de texte trop petit |
| [UX-12](#ux-12) | P1 | 1 | Design system (tactile) | Cibles tactiles trop petites |
| [UX-14](#ux-14) | P1 | décision | Accessibilité | Le zoom est bloqué sur téléphone et tablette (user-scalable=no + annulation du pincement), décision du porteur |
| [UX-03](#ux-03) | P2 | 2 | Socle (téléphone) | Les catégories défilent à l'horizontale dans l'en-tête  |
| [UX-04](#ux-04) | P2 | 2 | Socle (ordinateur) | L'accueil n'a pas d'entrée dans le menu ordinateur (seul le logo y mène) et, sur l'accueil, la colonne de gauc |
| [UX-05](#ux-05) | P2 | 5 | Socle | Il n'existe aucun moyen de chercher une page, un salarié, un fournisseur ou un produit depuis n'importe où  |
| [UX-06](#ux-06) | P2 | 2 | Socle (composants) | Le même composant d'onglets sert à la fois à changer de page et à filtrer une liste (« Toutes 0 \| À recevoir 0 |
| [UX-07](#ux-07) | P2 | 2 | Finance / RH / Achats | Des pages apparaissent à deux endroits ou sous deux noms  |
| [UX-08](#ux-08) | P2 | 2 | Réglages / Administration | La page « Structure et administration » commence par « Mon compte » (e-mail, identifiant, mot de passe), puis  |
| [UX-10](#ux-10) | P2 | 2 | Socle (multisite) | Sur le site, le restaurant se choisit dans chaque page (bouton « Brasserie Démo ▾ » en haut à gauche du conten |
| [UX-13](#ux-13) | P2 | 1 | Responsive (tablette) | Une tablette en paysage reçoit la mise en page ordinateur (colonne + catégories) avec des boutons de 32–40 px  |
| [UX-15](#ux-15) | P2 | 1 | Accessibilité | Violations axe « sérieuses » ou « critiques » restantes (hors zoom)  |
| [UX-16](#ux-16) | P2 | 1 | Accessibilité / tactile | Beaucoup d'explications ne vivent que dans des infobulles de souris (title=)  |
| [UX-17](#ux-17) | P2 | 3 | Design system | Le document du design system est en partie faux  |
| [UX-18](#ux-18) | P2 | 3 | Design system | Beaucoup de valeurs écrites en dur  |
| [UX-19](#ux-19) | P2 | 3 | Design system (confirmations) | Les suppressions et actions sensibles utilisent tantôt la boîte native du navigateur (confirm(), 18 fichiers), |
| [UX-23](#ux-23) | P2 | 3 | Formulaires / filtres | Il reste 41 filtres qui demandent un clic « Afficher » ou « Appliquer » après le choix (les audits Achats et R |
| [UX-25](#ux-25) | P2 | 4 | RH & Planning | Sur téléphone, Équipe affiche 3 boutons, 1 recherche et 5 listes de filtres empilées avant le premier salarié  |
| [UX-26](#ux-26) | P2 | 4 | RH & Planning | Sur téléphone, la grille semaine montre 2 jours à la fois et 63 cibles sous 24 px (jours 23 px de haut)  |
| [UX-27](#ux-27) | P2 | 4 | Finance / Réglages / Marketing | Pages très longues au téléphone (et lourdes  |
| [UX-29](#ux-29) | P2 | 2 | Socle (compte) | La déconnexion est une icône de 36 px (31 px affichés à l'ordinateur) collée à l'avatar, en un clic, sans libe |
| [UX-36](#ux-36) | P2 | 1 | Tests | Le test d'accessibilité automatique ne couvre que 18 pages, dont 6 aujourd'hui masquées (/reservations, /confo |
| [UX-09](#ux-09) | P3 | 2 | Socle | Pas de fil d'Ariane commun  |
| [UX-20](#ux-20) | P3 | 3 | Contenu | Pluriels approximatifs « 4 alerte(s) », « 0/2 signé(s) », « 1 élément(s) » |
| [UX-21](#ux-21) | P3 | 3 | Icônes | Émojis utilisés comme icônes à côté de la bibliothèque lucide (229 fichiers)  |
| [UX-22](#ux-22) | P3 | 3 | Retours d'action | Les retours après action ont plusieurs formes  |
| [UX-24](#ux-24) | P3 | 3 | Formulaires (dates) | Les champs date dépendent du navigateur  |
| [UX-28](#ux-28) | P3 | 4 | Accueil | Une même tâche apparaît une fois par établissement (« CP N-1 à solder avant le 31/05 » ×2)  |
| [UX-30](#ux-30) | P3 | 4 | Finance | 8 cartes au même poids visuel, chacune avec 2 comparaisons et un lien « D'où vient ce chiffre ? » de 16 px  |
| [UX-31](#ux-31) | P3 | 4 | Achats | Titre « Bonjour |
| [UX-32](#ux-32) | P3 | 4 | RH & Planning | Les alertes de la semaine (repos de 11 h non respecté…) sont en bas de la grille, hors écran dès qu'il y a plu |
| [UX-33](#ux-33) | P3 | 5 | Socle (ordinateur) | Aucun raccourci clavier général (seuls le planning et le plan de salle en ont) |
| [UX-34](#ux-34) | P3 | 5 | Socle | Ni favoris ni « récemment ouverts » (les favoris de menu du 04/12 ne sont plus visibles) |
| [UX-35](#ux-35) | P3 | 5 | Intelligence contextuelle | L'accueil « À faire » trie par importance mais pas par moment de la journée ni par rôle (un manager pendant le |
| [UX-37](#ux-37) | P4 | 1 | Sémantique | Deux titres de niveau 1 sur /menus |
| [UX-38](#ux-38) | P4 | 4 | Planning | Bouton « ✍ Envoyer à signer » en secondaire à côté du primaire « Publier la semaine » et de 4 icônes sans libe |

## Fiches détaillées

### UX-01

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-01 |
| 2. Module | Socle (navigation) |
| 3. Page et route | toutes les pages connectées |
| 4. Composant / fichier | `src/lib/shell/categories.ts, src/components/shell/sub-nav.tsx, src/app/(app)/haccp/layout.tsx, src/app/(app)/finance/*, src/app/(app)/reputation/*` |
| 5. Problème actuel | Trois modèles de navigation coexistent : HACCP = 1 entrée à gauche + 6 onglets dans la page (dont « Tout le HACCP » qui regroupe 14 pages) ; Achats = 9 entrées à gauche + onglets sur 2 niveaux (Fournisseurs et prix › Fournisseurs › Les fournisseurs / Le planning) ; Finance = 6 entrées à gauche + 6 onglets différents ; Marketing › Google = 15 onglets. |
| 6. Preuve | Mesure du 15/12 (compte propriétaire, ordinateur) : 33 entrées dans la colonne de gauche et 132 onglets dans les pages (donnees/navigation.json). Capture captures/ordi-haccp.webp. |
| 7. Profils impactés | Tous, surtout directeur d'exploitation, gérant multisite, responsable administratif (changent de module plusieurs fois par jour) |
| 8. Principe UX/UI | Loi de Jakob, loi de Hick, cohérence (Nielsen n°4), reconnaissance plutôt que mémorisation |
| 9. Conséquences opérationnelles | L'utilisateur doit réapprendre où chercher dans chaque module ; les pages rangées dans « Tout le HACCP » ou « Plus » sont introuvables sans les connaître. |
| 10. Solution recommandée | Une règle unique pour les 5 packs : catégorie (haut) → 5 à 7 pages du module (gauche, sections si besoin) → aucun onglet de navigation dans la page ; les sous-pages rares passent dans une page « Registres et réglages » du module. Table de correspondance complète dans 04-navigation.md. Aucune page supprimée, aucune route changée (les anciennes adresses restent). |
| 11. Résultat attendu | Même geste partout : 2 clics maximum de n'importe où vers n'importe quelle page fréquente. |
| 12. Clics économisés | 1 à 2 clics par page « cachée » (ex. Relevés : 2 → 1 depuis un autre module) |
| 13. Gain de temps | Estimé : 5 à 10 s par recherche de page, surtout la première semaine |
| 14. Complexité | L (≈ 3 j) |
| 15. Risque de régression | Moyen : tests e2e qui cliquent sur des onglets ; liens profonds à garder |
| 16. Critères de validation | Chaque module : ≤ 7 entrées à gauche, 0 onglet de navigation dans la page ; e2e verts ; toutes les routes de 03-inventaire-pages.md toujours ouvertes ; test unitaire « une page = une entrée ou une page parent ». |
| 17. Priorité · lot proposé | P1 · lot 2 |

### UX-02

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-02 |
| 2. Module | Socle (téléphone) |
| 3. Page et route | barre du bas, toutes les pages sur téléphone |
| 4. Composant / fichier | `src/components/shell/tab-bar.tsx (purchasingTabs, rhTabs, financeTabs), src/lib/shell/navigation.ts` |
| 5. Problème actuel | La barre du bas a une logique différente selon le module : RH, Achats et Finance ont leur barre ; HACCP, Marketing et Réglages gardent la barre générique (Accueil, Résultat, Inventaire, Commandes, HACCP). Dans Achats, l'onglet central « Menu » ouvre l'accueil Achats alors qu'ailleurs « Menu » ouvre le tiroir ; il n'y a plus de tiroir dans Achats. |
| 6. Preuve | Captures tel-marketing-affichage.webp (Résultat/Inventaire/Commandes dans Marketing), tel-achats-commander.webp, tel-planning.webp. Code : TabBar choisit purchasingTabs → rhTabs → financeTabs → onglets par défaut. |
| 7. Profils impactés | Manager, chef de cuisine, serveur, responsable achats sur téléphone |
| 8. Principe UX/UI | Loi de Jakob, cohérence, prévention des erreurs (même mot = même action) |
| 9. Conséquences opérationnelles | Un manager en salle qui touche « Menu » dans Achats n'obtient pas le menu ; dans Marketing la barre propose des métiers sans rapport. |
| 10. Solution recommandée | Une barre par pack (HACCP : Aujourd'hui, Relevés, Nettoyage, Historique ; Marketing : Affiches, Ma carte, Avis, Clients ; Réglages : la barre de l'Accueil) + toujours « Plus » à droite qui ouvre le tiroir. L'onglet central Achats garde le logo mais s'appelle « Achats ». |
| 11. Résultat attendu | Barre prévisible : 4 gestes du module + Plus, toujours au même endroit. |
| 12. Clics économisés | 1 clic de moins pour revenir au menu depuis Achats ; 0 onglet hors sujet |
| 13. Gain de temps | Estimé 2 à 4 s par changement de section sur téléphone |
| 14. Complexité | S (≈ 0,5 j) |
| 15. Risque de régression | Faible (applis des stores : garder leurs barres propres, déjà distinctes) |
| 16. Critères de validation | Sur chaque pack, la barre ne contient que des pages du pack + Plus ; aucun onglet nommé « Menu » sauf le tiroir ; captures avant/après 390 px. |
| 17. Priorité · lot proposé | P1 · lot 2 |

### UX-03

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-03 |
| 2. Module | Socle (téléphone) |
| 3. Page et route | en-tête sur téléphone (≤ 430 px) |
| 4. Composant / fichier | `src/components/shell/category-bar.tsx, src/app/(app)/layout.tsx (header)` |
| 5. Problème actuel | Les catégories défilent à l'horizontale dans l'en-tête : la catégorie active est centrée et ses voisines coupées (« ning », « nats », « ice »). À 320 px, une seule catégorie est visible. |
| 6. Preuve | Captures tel-accueil.webp, tel-finance.webp, 320-accueil.webp. |
| 7. Profils impactés | Tous sur téléphone |
| 8. Principe UX/UI | Gestalt (continuité cassée), visibilité de l'état (Nielsen n°1) |
| 9. Conséquences opérationnelles | Texte coupé = impression de bug ; changer de module demande un glissement horizontal peu découvrable. |
| 10. Solution recommandée | Sur téléphone, remplacer la bande défilante par un bouton « Module en cours ▾ » (ouvre une feuille avec les 5 modules + Accueil, 56 px par ligne). Ordinateur inchangé. |
| 11. Résultat attendu | Le module en cours est toujours lisible en entier ; changement de module en 2 touches. |
| 12. Clics économisés | Identique (2) mais sans glisser |
| 13. Gain de temps | Estimé 1 à 2 s, surtout baisse d'erreurs |
| 14. Complexité | S (≈ 0,5 j) |
| 15. Risque de régression | Faible |
| 16. Critères de validation | À 320, 375, 390 et 430 px : aucun libellé coupé dans l'en-tête ; e2e de changement de module. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-04

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-04 |
| 2. Module | Socle (ordinateur) |
| 3. Page et route | / (Accueil « À faire ») |
| 4. Composant / fichier | `src/app/(app)/active-sidebar.tsx, src/lib/shell/categories.ts (activeEntry)` |
| 5. Problème actuel | L'accueil n'a pas d'entrée dans le menu ordinateur (seul le logo y mène) et, sur l'accueil, la colonne de gauche affiche la catégorie HACCP avec sa seule entrée, sans rapport avec la page. |
| 6. Preuve | Capture ordi-accueil.webp (colonne « HACCP › HACCP » sur la page À faire). |
| 7. Profils impactés | Directeur, gérant, propriétaire |
| 8. Principe UX/UI | Visibilité de l'état du système, reconnaissance |
| 9. Conséquences opérationnelles | Revenir à l'accueil suppose de savoir que le logo est cliquable ; la colonne laisse croire qu'on est dans HACCP. |
| 10. Solution recommandée | « Accueil » en tête des catégories (ordinateur et tiroir) ; sur l'accueil, la colonne liste les 5 modules avec leur compteur de tâches (déjà calculé par home-todo). |
| 11. Résultat attendu | Point de retour évident ; colonne utile sur l'accueil. |
| 12. Clics économisés | 0 (découvrabilité) |
| 13. Gain de temps | Non chiffrable (apprentissage) |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Sur /, entrée Accueil active ; aucune catégorie de module marquée active. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-05

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-05 |
| 2. Module | Socle |
| 3. Page et route | /recherche (orpheline) |
| 4. Composant / fichier | `src/app/(app)/recherche/page.tsx, src/components/shell/side-tools.tsx` |
| 5. Problème actuel | Il n'existe aucun moyen de chercher une page, un salarié, un fournisseur ou un produit depuis n'importe où : la page /recherche existe mais aucun lien n'y mène (la recherche globale a été retirée le 05/12/2026 à la demande du porteur). |
| 6. Preuve | grep : seul /recherche/page.tsx référence /recherche ; DESIGN_SYSTEM.md parle encore d'une recherche dans la colonne. |
| 7. Profils impactés | Gérant 15 restaurants, RH, comptable, contrôleur de gestion |
| 8. Principe UX/UI | Loi de Hick, flexibilité et efficacité (Nielsen n°7) |
| 9. Conséquences opérationnelles | Pour ouvrir la fiche d'un salarié précis : Catégorie RH → Équipe → filtre → clic (4 gestes) au lieu de 2. |
| 10. Solution recommandée | DÉCISION DU PORTEUR : réintroduire une recherche discrète (loupe + Ctrl K) qui cherche pages, salariés, fournisseurs, produits, recettes, dans les droits de l'utilisateur. Sinon, supprimer la page orpheline. |
| 11. Résultat attendu | Accès direct à tout en 2 gestes pour les utilisateurs avancés, sans rien imposer aux autres. |
| 12. Clics économisés | 2 à 3 clics économisés par recherche |
| 13. Gain de temps | Estimé 5 s par recherche, plusieurs fois par jour pour la direction |
| 14. Complexité | M (≈ 1,5 j) |
| 15. Risque de régression | Moyen : respecter permissions et organisation (assertPermission + organization_id) |
| 16. Critères de validation | Résultats filtrés par droits (test d'intégration lecture seule / gérant Café) ; Ctrl K au clavier ; rien d'affiché pour un salarié. |
| 17. Priorité · lot proposé | P2 · lot 5 |

### UX-06

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-06 |
| 2. Module | Socle (composants) |
| 3. Page et route | /achats/receptions, /stocks/inventaires, /finance/factures, /clients, /reputation… |
| 4. Composant / fichier | `src/components/shell/sub-nav.tsx et usages` |
| 5. Problème actuel | Le même composant d'onglets sert à la fois à changer de page et à filtrer une liste (« Toutes 0 \| À recevoir 0 \| En retard 0 »), parfois sur la même page que de vrais onglets (Inventaires : 3 onglets de pages + 3 filtres). |
| 6. Preuve | donnees/navigation.json : /stocks/inventaires = Inventaires \| Pertes \| Ratio matière \| Tous 1 \| Brouillons 0 \| Terminés 1. |
| 7. Profils impactés | Chef, responsable achats, comptable |
| 8. Principe UX/UI | Gestalt (similarité), cohérence |
| 9. Conséquences opérationnelles | On ne sait pas si on change de page ou si on filtre ; le bouton Retour du navigateur se comporte différemment. |
| 10. Solution recommandée | Filtres = pastilles (chips) avec compteur, alignées à gauche au-dessus de la liste ; onglets réservés aux pages (et, après UX-01, presque supprimés). |
| 11. Résultat attendu | Deux formes visuelles pour deux actions différentes. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Baisse d'erreurs (non chiffrée) |
| 14. Complexité | M |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Aucun nav[aria-label] ne contient de filtre ; les filtres sont des boutons aria-pressed. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-07

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-07 |
| 2. Module | Finance / RH / Achats |
| 3. Page et route | /finance/masse-salariale + /rh/masse-salariale ; /banque + /banque/pennylane ; /fournisseurs + /achats/mercuriales + /achats/comparatif |
| 4. Composant / fichier | `categories.ts, layouts Finance et Banque` |
| 5. Problème actuel | Des pages apparaissent à deux endroits ou sous deux noms : Masse salariale (RH et Finance), Trésorerie et Pennylane (entrées à gauche ET onglets de la même page), « Fournisseurs et prix » (gauche) qui ouvre Fournisseurs \| Mercuriales \| Meilleur prix puis Les fournisseurs \| Le planning. |
| 6. Preuve | donnees/navigation.json (/banque et /banque/pennylane ont les mêmes 7 onglets que les entrées à gauche). |
| 7. Profils impactés | Contrôleur de gestion, comptable, propriétaire |
| 8. Principe UX/UI | Architecture de l'information, une seule source de vérité |
| 9. Conséquences opérationnelles | Doute sur « laquelle est la bonne » ; deux chemins = deux façons d'apprendre. |
| 10. Solution recommandée | Une seule page par sujet, rangée dans le module propriétaire ; l'autre module y renvoie par un lien contextuel (« Voir dans Finance »). Pas de suppression de calcul. |
| 11. Résultat attendu | Un sujet = une adresse. |
| 12. Clics économisés | 0 à 1 |
| 13. Gain de temps | Estimé faible, gros gain de clarté |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Aucun libellé de menu en double dans la même catégorie ; liens croisés présents. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-08

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-08 |
| 2. Module | Réglages / Administration |
| 3. Page et route | /administration |
| 4. Composant / fichier | `src/app/(app)/administration/page.tsx` |
| 5. Problème actuel | La page « Structure et administration » commence par « Mon compte » (e-mail, identifiant, mot de passe), puis sociétés, établissements… : 6 765 px de haut sur téléphone, 203 éléments cliquables. |
| 6. Preuve | Capture tel-administration.webp ; mesures-pages.csv. |
| 7. Profils impactés | Propriétaire, responsable administratif |
| 8. Principe UX/UI | Architecture de l'information, divulgation progressive |
| 9. Conséquences opérationnelles | Changer son mot de passe oblige à ouvrir la structure de la société ; la structure est noyée sous des réglages personnels. |
| 10. Solution recommandée | « Mon compte » dans le menu de l'avatar (/profil) ; /administration devient un sommaire de 6 cartes (Sociétés, Établissements, Membres et accès, Appareils, Journal d'audit, Fermer le compte). |
| 11. Résultat attendu | Page courte, chaque réglage à 2 clics. |
| 12. Clics économisés | Mot de passe : 3 → 2 clics, sans défilement |
| 13. Gain de temps | Estimé 10 s |
| 14. Complexité | M |
| 15. Risque de régression | Faible (formulaires déplacés, mêmes actions serveur) |
| 16. Critères de validation | Hauteur /administration < 1 500 px à 390 px ; e2e mot de passe vert. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-09

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-09 |
| 2. Module | Socle |
| 3. Page et route | pages de détail (/equipe/[id], /administration/membres/[id], /stocks/produits/nouveau…) |
| 4. Composant / fichier | `PageHeader (src/components/ui/primitives.tsx) et liens « ← Retour » ad hoc` |
| 5. Problème actuel | Pas de fil d'Ariane commun ; chaque page profonde a son propre lien « ← Retour aux membres », « ← Mercuriales », souvent haut de 20 px. |
| 6. Preuve | Parcours : « ← Retour aux membres » 154×20 px, « ← Mercuriales » 96×20 px (targets.json). |
| 7. Profils impactés | Tous |
| 8. Principe UX/UI | Visibilité de l'état, loi de Fitts |
| 9. Conséquences opérationnelles | On perd sa position dans les pages profondes ; cible trop petite au doigt. |
| 10. Solution recommandée | Fil d'Ariane dans PageHeader (Module › Page › Détail), généré depuis la navigation ; lien parent en 44 px sur téléphone. |
| 11. Résultat attendu | Position toujours lisible. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Non chiffré |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Toutes les pages à identifiant affichent un fil d'Ariane ; cible ≥ 44 px au doigt. |
| 17. Priorité · lot proposé | P3 · lot 2 |

### UX-10

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-10 |
| 2. Module | Socle (multisite) |
| 3. Page et route | toutes les pages à établissement |
| 4. Composant / fichier | `EstablishmentPicker (pages), RestaurantSwitcher (src/components/shell/restaurant-switcher.tsx, applis seulement), src/lib/web/scope.ts` |
| 5. Problème actuel | Sur le site, le restaurant se choisit dans chaque page (bouton « Brasserie Démo ▾ » en haut à gauche du contenu, ou liste « Tous les établissements (groupe) » + « Appliquer » en Finance) ; le sélecteur global n'existe que dans les applications des stores. |
| 6. Preuve | Captures ordi-haccp.webp, ordi-planning.webp, ordi-finance-mon-argent.webp ; layout.tsx n'affiche RestaurantSwitcher que si storeApp. |
| 7. Profils impactés | Propriétaire de groupe, gérant de 15 restaurants, directeur d'exploitation |
| 8. Principe UX/UI | Conservation du contexte, cohérence |
| 9. Conséquences opérationnelles | Le contexte change d'apparence d'un module à l'autre ; en Finance il faut cliquer « Appliquer ». |
| 10. Solution recommandée | Un seul sélecteur « Restaurant » dans l'en-tête (le choix est déjà mémorisé par cookie) ; les pages lisent ce choix ; « Tous » pour la direction. |
| 11. Résultat attendu | Je choisis mon restaurant une fois, tous les modules suivent. |
| 12. Clics économisés | 1 à 2 clics économisés par changement de module |
| 13. Gain de temps | Estimé 3 s × changements de module |
| 14. Complexité | M (≈ 1 j) |
| 15. Risque de régression | Moyen : pages qui forcent un établissement (HACCP, planning) ; garder requireEstablishment |
| 16. Critères de validation | Changer de restaurant en haut met à jour HACCP, Planning, Achats, Finance ; tests d'isolation inchangés. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-11

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-11 |
| 2. Module | Design system |
| 3. Page et route | toutes |
| 4. Composant / fichier | `src/app/globals.css (--app-zoom), ~1 100 classes text-[9..11px] et text-xs dans src/` |
| 5. Problème actuel | Trop de texte trop petit. Dans le code : 1 481 text-xs (12 px), 629 text-[11px], 44 text-[10px], 12 text-[9px]. Sur ordinateur, le zoom de densité (0,85 à 0,9) réduit encore : 11 px s'affichent à 9,4–9,9 px, 12 px à 10,2–10,8 px. |
| 6. Preuve | Mesure sur 253 pages : 31 % des éléments de texte sous 12 px affichés à l'ordinateur (12 114 / 38 846), 22 % au téléphone (8 670 / 38 902). Pires pages : /finance/simulations 68 %, /instagram/statistiques 61 %, /clients/analyse 57 %. |
| 7. Profils impactés | Tous, surtout direction de plus de 45 ans, plongeur et commis (lecture à distance, mains occupées) |
| 8. Principe UX/UI | Lisibilité (WCAG 1.4.4 et 1.4.12 indirects), charge cognitive |
| 9. Conséquences opérationnelles | Lecture fatigante, erreurs de lecture d'heures et de montants. |
| 10. Solution recommandée | Plancher de 12 px AFFICHÉS : jetons --text-caption 12/16, --text-meta 13/18 ; le zoom ordinateur ne s'applique plus aux légendes (min() ou tailles compensées) ; remplacer text-[9\|10\|11px] par les jetons ; garder la densité par les espacements plutôt que par la taille des lettres. |
| 11. Résultat attendu | 0 texte sous 12 px affichés, densité presque identique. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Non chiffrable ; baisse des erreurs de lecture |
| 14. Complexité | M (≈ 1,5 j, surtout mécanique) |
| 15. Risque de régression | Moyen : retours à la ligne dans les grilles (planning, tableaux) à vérifier écran par écran |
| 16. Critères de validation | Crawler : 0 élément < 12 px affichés sur les 279 pages à 1440, 1280 et 390 px ; captures avant/après des 20 écrans clés ; aucun débordement horizontal. |
| 17. Priorité · lot proposé | P1 · lot 1 |

### UX-12

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-12 |
| 2. Module | Design system (tactile) |
| 3. Page et route | toutes sur téléphone et tablette |
| 4. Composant / fichier | `src/components/ui/primitives.tsx (buttonClass h-10/h-8, field h-10), 534 h-9 et 204 h-8 dans src/` |
| 5. Problème actuel | Cibles tactiles trop petites. Bouton standard 40 px, petit bouton 32 px, liens « D'où vient ce chiffre ? » 16 px, pastilles « ? » 20 px, en-têtes de jours du planning 23 px. |
| 6. Preuve | Téléphone 390 px, 253 pages, éléments visibles du contenu, de l'en-tête et de la barre du bas : 7 161 cibles, 828 (11,6 %) sous 24 px (minimum WCAG 2.2 AA 2.5.8, hors exceptions d'espacement non vérifiées une à une) et 4 631 (65 %) sous 44 px. Hauteurs les plus fréquentes sous 44 : 40 px (2 401), 36 (654), 32 (437), 16 (327), 20 (270). Pires pages : /notifications/preferences (89 « Plus d'informations » de 20 px), /planning (63), /administration/journal (51). |
| 7. Profils impactés | Serveur, barman, commis, plongeur (mains mouillées, gants, une main), manager en rush |
| 8. Principe UX/UI | Loi de Fitts, WCAG 2.5.8 |
| 9. Conséquences opérationnelles | Touches ratées, mauvaise ligne validée, frustration en service. |
| 10. Solution recommandée | Sur pointeur grossier (@media (pointer:coarse)) : bouton 48 px, petit bouton 44, champs 48, liens d'action avec zone de 44 px (padding ou pseudo-élément) ; icônes seules 44×44 ; espacement ≥ 8 px entre cibles. Ordinateur à la souris inchangé. |
| 11. Résultat attendu | ≥ 95 % des cibles ≥ 44 px au doigt, 0 sous 24 px. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Estimé : 1 erreur de touche évitée sur 10 sur les écrans de terrain |
| 14. Complexité | M (≈ 1 j) |
| 15. Risque de régression | Moyen : pages denses (planning) à reprendre ; ne pas toucher aux tablettes appairées déjà grandes |
| 16. Critères de validation | Crawler cibles : < 24 px = 0, < 44 px ≤ 5 % à 390 px ; axe target-size sans violation. |
| 17. Priorité · lot proposé | P1 · lot 1 |

### UX-13

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-13 |
| 2. Module | Responsive (tablette) |
| 3. Page et route | toutes à 1024 px tactile (iPad paysage) |
| 4. Composant / fichier | `globals.css (zoom réservé à la souris : bien), breakpoints lg` |
| 5. Problème actuel | Une tablette en paysage reçoit la mise en page ordinateur (colonne + catégories) avec des boutons de 32–40 px et des textes de 11 px, alors qu'elle est utilisée au doigt en cuisine et en réserve. |
| 6. Preuve | Parcours tablette (768 px) : 14 528 cibles sous 44 px sur 18 049 ; captures tablette-paysage-planning.webp, tablette-paysage-releves.webp. |
| 7. Profils impactés | Chef, second, responsable achats (inventaire sur tablette), manager |
| 8. Principe UX/UI | Loi de Fitts, adaptation au contexte |
| 9. Conséquences opérationnelles | Mêmes erreurs de touche qu'au téléphone, sur l'appareil le plus utilisé en cuisine. |
| 10. Solution recommandée | Couvert par UX-12 (tailles pilotées par pointer:coarse, pas par la largeur). |
| 11. Résultat attendu | Tablette = tailles tactiles, quelle que soit la largeur. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Voir UX-12 |
| 14. Complexité | Inclus dans UX-12 |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Crawler 1024×768 hasTouch : mêmes seuils que UX-12. |
| 17. Priorité · lot proposé | P2 · lot 1 |

### UX-14

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-14 |
| 2. Module | Accessibilité |
| 3. Page et route | toutes sur téléphone et tablette |
| 4. Composant / fichier | `src/app/layout.tsx (viewport), src/components/shell/no-zoom.tsx` |
| 5. Problème actuel | Le zoom est bloqué sur téléphone et tablette (user-scalable=no + annulation du pincement), décision du porteur du 07/12/2026 pour un rendu « comme une application ». |
| 6. Preuve | axe-core : meta-viewport « critique » sur les 253 pages ; KNOWN_ISSUES.md ; tests/e2e/a11y.mjs désactive volontairement la règle. |
| 7. Profils impactés | Utilisateurs malvoyants, presbytes, contrôleurs qui lisent un registre |
| 8. Principe UX/UI | WCAG 1.4.4 (agrandissement du texte), niveau AA |
| 9. Conséquences opérationnelles | Une personne qui ne lit pas un chiffre ne peut pas l'agrandir ; ALTAIR ne peut pas être déclaré conforme AA. |
| 10. Solution recommandée | DÉCISION DU PORTEUR. Recommandé : rendre le zoom au site et au navigateur, le garder bloqué seulement sur les tablettes appairées (HACCP, pointeuse, commande) et dans les applications des stores, où le geste de pincement gêne. Avec UX-11, le besoin de zoomer devient rare. |
| 11. Résultat attendu | Conformité possible sans gêner les tablettes. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Accessibilité |
| 14. Complexité | S (≈ 0,25 j) |
| 15. Risque de régression | Faible (double-tap déjà neutralisé par touch-action) |
| 16. Critères de validation | axe meta-viewport sans violation sur le site ; tablettes appairées inchangées. |
| 17. Priorité · lot proposé | P1 · lot décision |

### UX-15

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-15 |
| 2. Module | Accessibilité |
| 3. Page et route | 17 pages (Finance, HACCP, RH, Ventes, Notifications…), voir liste |
| 4. Composant / fichier | `tableaux avec overflow-x (max-sm:overflow-x-auto) ; /haccp/receptions/nouvelle (#rc-photo) ; /achats/catalogue ; /haccp/etiquettes` |
| 5. Problème actuel | Violations axe « sérieuses » ou « critiques » restantes (hors zoom) : zone défilante non focalisable (17 pages, 33 éléments), contraste insuffisant (3 pages : /haccp/visite-blanche, /rh/affichages, /ventes/analyse), bouton sans nom (/achats/catalogue, /achats/commandes/du-jour, /haccp/etiquettes bouton réglages imprimante), champ sans libellé (/haccp/receptions/nouvelle #rc-photo), liste de définitions invalide (/rh/masse-salariale), lien distingué par la seule couleur (/aide/applications). |
| 6. Preuve | axe-core 4 sur 253 pages à 1440 et 390 px, règles wcag2a, 2aa, 21a, 21aa, 22aa (donnees/axe.json). |
| 7. Profils impactés | Utilisateurs clavier et lecteur d'écran ; contrôleurs |
| 8. Principe UX/UI | WCAG 2.1.1, 1.4.3, 4.1.2, 1.3.1, 1.4.1 |
| 9. Conséquences opérationnelles | Tableaux financiers illisibles au clavier ; boutons muets au lecteur d'écran. |
| 10. Solution recommandée | tabIndex=0 + role=region + aria-label sur les conteneurs défilants (un composant ScrollTable) ; aria-label sur les 3 boutons ; label sur #rc-photo ; jetons de contraste sur les 3 pastilles ; dl → ul. |
| 11. Résultat attendu | 0 violation sérieuse/critique hors décision zoom. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Conformité |
| 14. Complexité | S (≈ 0,5 j) |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Crawler axe : 0 violation serious/critical sur 279 pages (hors meta-viewport si UX-14 refusé). |
| 17. Priorité · lot proposé | P2 · lot 1 |

### UX-16

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-16 |
| 2. Module | Accessibilité / tactile |
| 3. Page et route | toutes |
| 4. Composant / fichier | `1 041 attributs title= dans src/ (ex. src/app/(app)/planning/page.tsx l. 396-402)` |
| 5. Problème actuel | Beaucoup d'explications ne vivent que dans des infobulles de souris (title=) : invisibles au doigt et mal lues par les lecteurs d'écran. Ex. planning : « 47h30 \| 4h37 \| +8h30 » et « Cpt +8h30 » ne sont expliqués que par title. |
| 6. Preuve | grep : 1 041 title= ; maquettes/m3-lisibilite-et-cibles.webp. |
| 7. Profils impactés | Manager, chef, RH sur téléphone/tablette |
| 8. Principe UX/UI | Reconnaissance plutôt que mémorisation, WCAG 1.3.1 |
| 9. Conséquences opérationnelles | Abréviations à apprendre par cœur ; sur tablette, aucune explication accessible. |
| 10. Solution recommandée | Composant Toggletip (bouton « ? » 44 px qui ouvre un petit encadré au toucher et au clavier) pour les explications utiles ; libellés en clair dans les cellules quand la place existe (maquette m3). |
| 11. Résultat attendu | Toute explication accessible au doigt. |
| 12. Clics économisés | +1 toucher pour lire l'aide, mais compréhension immédiate |
| 13. Gain de temps | Apprentissage |
| 14. Complexité | M |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Les compteurs du planning et des KPI ont un libellé visible ou un Toggletip ; plus de title= porteur d'information dans les écrans de terrain. |
| 17. Priorité · lot proposé | P2 · lot 1 |

### UX-17

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-17 |
| 2. Module | Design system |
| 3. Page et route | — |
| 4. Composant / fichier | `DESIGN_SYSTEM.md` |
| 5. Problème actuel | Le document du design system est en partie faux : lignes de l'ancienne charte bordeaux (v3) mêlées à la v4, colonne annoncée à 264 px (212 px depuis le 05/12), recherche et démonstration décrites alors qu'elles sont retirées, taille de bouton 40/32 px. |
| 6. Preuve | DESIGN_SYSTEM.md lignes 20-40 (tableau en double, --ring #9A5359, --aube #B8862F de la v3). |
| 7. Profils impactés | Développeurs, futurs agents |
| 8. Principe UX/UI | Design system centralisé |
| 9. Conséquences opérationnelles | Chaque nouvel écran recopie des valeurs différentes ; dérive visuelle. |
| 10. Solution recommandée | Réécrire DESIGN_SYSTEM.md à partir de 08-design-system.md (jetons réels de globals.css, échelle, composants, règles d'usage) et le tenir à jour à chaque lot. |
| 11. Résultat attendu | Une seule référence vraie. |
| 12. Clics économisés | — |
| 13. Gain de temps | Temps de développement |
| 14. Complexité | S |
| 15. Risque de régression | Nul (documentation) |
| 16. Critères de validation | Aucune valeur du document absente de globals.css ; relu par le fil « code ». |
| 17. Priorité · lot proposé | P2 · lot 3 |

### UX-18

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-18 |
| 2. Module | Design system |
| 3. Page et route | — |
| 4. Composant / fichier | `src/ (tous écrans)` |
| 5. Problème actuel | Beaucoup de valeurs écrites en dur : 13 tailles de texte arbitraires (9 à 28 px), 14 rayons différents (rounded-[10px] 648 fois alors que les jetons prévoient 12 et 20 px), 143 couleurs hexadécimales dans les pages (#1F6B3A ×25, #A3242A ×16, #C0262D ×13…), 374 <button> stylés à la main contre 451 Button/buttonClass. |
| 6. Preuve | Comptages grep du 15/12 (08-design-system.md). |
| 7. Profils impactés | Tous (cohérence perçue) |
| 8. Principe UX/UI | Cohérence (Nielsen n°4), Gestalt (similarité) |
| 9. Conséquences opérationnelles | Même action, quatre apparences ; mise à jour de charte impossible en un seul endroit. |
| 10. Solution recommandée | Jetons d'échelle (texte, rayon, ombre, hauteur) dans globals.css ; règles de lint (avec le lot 1 ESLint du fil « code ») interdisant text-[Npx], rounded-[Npx] et #hex dans src/app ; migration progressive écran par écran. |
| 11. Résultat attendu | ≤ 5 tailles de texte, 3 rayons, 0 hex dans les écrans. |
| 12. Clics économisés | — |
| 13. Gain de temps | Cohérence |
| 14. Complexité | L (≈ 3 j, à faire après le lot 4 « rangement » du fil code pour éviter les conflits) |
| 15. Risque de régression | Moyen (beaucoup de fichiers touchés) |
| 16. Critères de validation | Lint vert ; captures des 20 écrans clés identiques à ± 2 px. |
| 17. Priorité · lot proposé | P2 · lot 3 |

### UX-19

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-19 |
| 2. Module | Design system (confirmations) |
| 3. Page et route | 18 fichiers |
| 4. Composant / fichier | `grep confirm( dans src/` |
| 5. Problème actuel | Les suppressions et actions sensibles utilisent tantôt la boîte native du navigateur (confirm(), 18 fichiers), tantôt une modale <dialog> maison (9), tantôt rien. |
| 6. Preuve | Comptage grep ; style système de Chrome/Safari différent de l'interface. |
| 7. Profils impactés | Gérant, RH, responsable achats |
| 8. Principe UX/UI | Prévention des erreurs, cohérence |
| 9. Conséquences opérationnelles | Confirmation au look étranger, non traduite par certains navigateurs ; aucune annulation possible après coup. |
| 10. Solution recommandée | Un composant ConfirmDialog unique (titre, conséquence en une phrase, bouton danger à droite, focus sur Annuler) ; pour les suppressions réversibles, « Annuler » pendant 10 s au lieu d'une question. |
| 11. Résultat attendu | Toutes les confirmations identiques ; moins de questions inutiles. |
| 12. Clics économisés | −1 clic sur les suppressions réversibles |
| 13. Gain de temps | Estimé 2 s par suppression |
| 14. Complexité | M |
| 15. Risque de régression | Moyen : ne jamais retirer une confirmation légale/financière (clôture, envoi DPAE, suppression de société) |
| 16. Critères de validation | 0 confirm( dans src/ ; e2e des suppressions verts. |
| 17. Priorité · lot proposé | P2 · lot 3 |

### UX-20

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-20 |
| 2. Module | Contenu |
| 3. Page et route | 443 occurrences |
| 4. Composant / fichier | `grep "(s)" dans src/` |
| 5. Problème actuel | Pluriels approximatifs « 4 alerte(s) », « 0/2 signé(s) », « 1 élément(s) ». |
| 6. Preuve | Capture ordi-planning.webp (« 4 alerte(s) », « 0/2 signé(s) »). |
| 7. Profils impactés | Tous |
| 8. Principe UX/UI | Qualité perçue |
| 9. Conséquences opérationnelles | Impression de logiciel inachevé. |
| 10. Solution recommandée | Fonction plural(n, 'alerte') dans src/lib/format ; remplacement mécanique. |
| 11. Résultat attendu | Textes naturels. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Image |
| 14. Complexité | S |
| 15. Risque de régression | Faible (tests qui lisent le texte) |
| 16. Critères de validation | 0 « (s) » visible dans les captures des 279 pages. |
| 17. Priorité · lot proposé | P3 · lot 3 |

### UX-21

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-21 |
| 2. Module | Icônes |
| 3. Page et route | 14 pages (/reputation 32 émojis, /planning/modeles 33, /calendrier-marketing 25, /reputation/reponses 25…) |
| 4. Composant / fichier | `★ ×28, ✓ ×20, 🍽 ×6, ✍ ×5, ⚠ ×2 dans src/` |
| 5. Problème actuel | Émojis utilisés comme icônes à côté de la bibliothèque lucide (229 fichiers) : rendu différent selon le téléphone, taille et couleur non maîtrisées. |
| 6. Preuve | Parcours : émojis visibles dans 14 pages ; « ✍ Envoyer à signer » dans le planning. |
| 7. Profils impactés | Tous |
| 8. Principe UX/UI | Cohérence, qualité perçue |
| 9. Conséquences opérationnelles | Rendu inégal Android/iPhone ; look moins professionnel. |
| 10. Solution recommandée | Remplacer par lucide (Star, Check, Utensils, PenLine, TriangleAlert) ; garder les étoiles de note dessinées en SVG. |
| 11. Résultat attendu | Une seule famille d'icônes. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Image |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | 0 émoji dans main sur les 279 pages (sauf textes saisis par l'utilisateur). |
| 17. Priorité · lot proposé | P3 · lot 3 |

### UX-22

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-22 |
| 2. Module | Retours d'action |
| 3. Page et route | toutes |
| 4. Composant / fichier | `99 aria-live, ~10 toasts, retours par paramètre d'URL` |
| 5. Problème actuel | Les retours après action ont plusieurs formes : bandeau dans la page après rechargement, texte à côté du bouton, toast, ou rien de visible hors de l'écran (formulaire bas de page). |
| 6. Preuve | Comptages grep ; parcours nettoyage : « Enregistrement… » puis retour sans message visible à l'écran suivant (journeys, captures j-*). |
| 7. Profils impactés | Tous |
| 8. Principe UX/UI | Visibilité de l'état du système (Nielsen n°1) |
| 9. Conséquences opérationnelles | Doute « est-ce enregistré ? » → double clic, double saisie. |
| 10. Solution recommandée | Un seul système : bouton occupé (déjà fait) + toast en bas (au-dessus de la barre) « Enregistré · Annuler » 4 s, role=status ; erreurs à côté du champ. |
| 11. Résultat attendu | Chaque action a le même accusé de réception. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Baisse des doubles saisies |
| 14. Complexité | M |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Chaque action serveur des 20 écrans clés affiche un toast ; test e2e qui le vérifie. |
| 17. Priorité · lot proposé | P3 · lot 3 |

### UX-23

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-23 |
| 2. Module | Formulaires / filtres |
| 3. Page et route | 35 « Afficher », 6 « Appliquer » (ex. /finance/mon-argent) |
| 4. Composant / fichier | `86 formulaires method=get ; SubmitOnChange (src/components/ui/submit-on-change.tsx) existe déjà` |
| 5. Problème actuel | Il reste 41 filtres qui demandent un clic « Afficher » ou « Appliquer » après le choix (les audits Achats et RH en ont déjà retiré une partie). |
| 6. Preuve | Capture ordi-finance-mon-argent.webp (Établissement, Du, Au, Appliquer). |
| 7. Profils impactés | Direction, comptable, contrôleur de gestion |
| 8. Principe UX/UI | Loi de Tesler, efficacité |
| 9. Conséquences opérationnelles | Choix sans effet tant qu'on n'a pas cliqué : on croit lire la bonne période alors que non. |
| 10. Solution recommandée | SubmitOnChange partout ; pour les dates : pastilles « Ce mois · Mois dernier · 30 jours · Cette année » puis « Autre période ». |
| 11. Résultat attendu | Le filtre agit dès le choix. |
| 12. Clics économisés | −1 clic par filtre |
| 13. Gain de temps | Estimé 1–2 s × plusieurs fois par jour |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | 0 bouton Afficher/Appliquer dans les filtres (crawler). |
| 17. Priorité · lot proposé | P2 · lot 3 |

### UX-24

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-24 |
| 2. Module | Formulaires (dates) |
| 3. Page et route | 166 champs date |
| 4. Composant / fichier | `input type=date` |
| 5. Problème actuel | Les champs date dépendent du navigateur ; dans le Chromium du test, ils s'affichaient en mm/jj/aaaa malgré la langue fr-FR. À vérifier sur appareils réels. |
| 6. Preuve | Capture ordi-finance-mon-argent.webp (12/01/2026 pour le 1er décembre). NON VÉRIFIÉ sur un vrai Chrome français ni Safari. |
| 7. Profils impactés | Tous |
| 8. Principe UX/UI | Prévention des erreurs |
| 9. Conséquences opérationnelles | Risque d'inverser jour et mois sur une période financière. |
| 10. Solution recommandée | Afficher la date en toutes lettres à côté (« du lun. 1 déc. au lun. 15 déc. ») et proposer les pastilles d'UX-23. |
| 11. Résultat attendu | Aucune ambiguïté de période. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Erreurs évitées |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Contrôle manuel sur Chrome Windows fr, Safari iPhone, Chrome Android. |
| 17. Priorité · lot proposé | P3 · lot 3 |

### UX-25

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-25 |
| 2. Module | RH & Planning |
| 3. Page et route | /equipe (téléphone) |
| 4. Composant / fichier | `src/app/(app)/equipe/page.tsx` |
| 5. Problème actuel | Sur téléphone, Équipe affiche 3 boutons, 1 recherche et 5 listes de filtres empilées avant le premier salarié ; puis un tableau d'ordinateur coupé (e-mail tronqué, colonnes hors écran). |
| 6. Preuve | Capture tel-equipe.webp ; maquette m2 (droite). |
| 7. Profils impactés | Directeur de restaurant, manager, RH |
| 8. Principe UX/UI | Divulgation progressive, loi de Fitts, adaptation mobile |
| 9. Conséquences opérationnelles | Trouver un salarié = défiler 600 px puis lire un tableau coupé. |
| 10. Solution recommandée | Recherche + bouton « Filtres · n » (volet) ; une carte par salarié (initiales, nom, poste/équipe, contrat, accès) ; « + Ajouter » flottant en bas à droite ; tableau inchangé à l'ordinateur. |
| 11. Résultat attendu | Premier salarié visible sans défiler. |
| 12. Clics économisés | 0 (−600 px de défilement) |
| 13. Gain de temps | Estimé 3 s par recherche |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | À 390 px, premier salarié au-dessus de la ligne de flottaison ; aucune colonne coupée. |
| 17. Priorité · lot proposé | P2 · lot 4 |

### UX-26

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-26 |
| 2. Module | RH & Planning |
| 3. Page et route | /planning (téléphone et tablette portrait) |
| 4. Composant / fichier | `src/app/(app)/planning/page.tsx, grid.tsx` |
| 5. Problème actuel | Sur téléphone, la grille semaine montre 2 jours à la fois et 63 cibles sous 24 px (jours 23 px de haut) ; les compteurs du salarié sont abrégés. |
| 6. Preuve | Capture tel-planning.webp ; targets.json (/planning 63 < 24 px). |
| 7. Profils impactés | Manager, directeur de salle, chef |
| 8. Principe UX/UI | Loi de Fitts, adaptation mobile |
| 9. Conséquences opérationnelles | Faire le planning au téléphone est pénible ; on le reporte à l'ordinateur. |
| 10. Solution recommandée | Sur téléphone, vue « Jour » par défaut avec balayage gauche/droite, et vue « Salarié » (sa semaine en liste) ; en-têtes de jours 44 px ; compteurs en clair (maquette m3). |
| 11. Résultat attendu | Ajuster un shift au téléphone en 3 touches. |
| 12. Clics économisés | Estimé −2 touches par modification |
| 13. Gain de temps | Estimé 10 s par modification |
| 14. Complexité | M |
| 15. Risque de régression | Moyen (glisser-déposer du planning, tests e2e planning) |
| 16. Critères de validation | 0 cible < 24 px à 390 px sur /planning ; e2e planning verts. |
| 17. Priorité · lot proposé | P2 · lot 4 |

### UX-27

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-27 |
| 2. Module | Finance / Réglages / Marketing |
| 3. Page et route | /banque/operations (13 336 px, 4 124 mots, 2 387 éléments), /finance/resultat (10 222 px), /referencement (6 993), /administration (6 765), /finance/masse-salariale (6 221) |
| 4. Composant / fichier | `pages citées` |
| 5. Problème actuel | Pages très longues au téléphone (et lourdes : jusqu'à 2 387 éléments). |
| 6. Preuve | mesures-pages.csv (hauteur au téléphone, mots, éléments). |
| 7. Profils impactés | Comptable, contrôleur de gestion, propriétaire |
| 8. Principe UX/UI | Divulgation progressive, charge cognitive |
| 9. Conséquences opérationnelles | L'information importante est perdue en bas ; défilement interminable. |
| 10. Solution recommandée | Résumé en haut (3 chiffres + phrase), sections repliables fermées par défaut, pagination de 50 lignes (opérations), « Voir tout » vers la version ordinateur. |
| 11. Résultat attendu | Aucune page > 3 écrans de haut au téléphone sans sommaire. |
| 12. Clics économisés | +1 pour ouvrir une section, −10 écrans de défilement |
| 13. Gain de temps | Estimé 20–30 s pour trouver une ligne |
| 14. Complexité | M |
| 15. Risque de régression | Faible (affichage seulement, calculs inchangés) |
| 16. Critères de validation | Hauteur < 3 000 px à 390 px pour les 5 pages ; chiffres identiques avant/après. |
| 17. Priorité · lot proposé | P2 · lot 4 |

### UX-28

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-28 |
| 2. Module | Accueil |
| 3. Page et route | / |
| 4. Composant / fichier | `src/lib/home/todo.ts, src/app/(app)/packs-home.tsx` |
| 5. Problème actuel | Une même tâche apparaît une fois par établissement (« CP N-1 à solder avant le 31/05 » ×2) ; pour un gérant de 15 restaurants, la liste devient 15 fois plus longue. |
| 6. Preuve | Capture ordi-accueil.webp. |
| 7. Profils impactés | Propriétaire de groupe, gérant multisite |
| 8. Principe UX/UI | Gestalt (regroupement), loi de Miller |
| 9. Conséquences opérationnelles | Liste répétitive, priorités noyées. |
| 10. Solution recommandée | Regrouper par type de tâche avec pastilles d'établissements (« CP N-1 à solder · Brasserie (3), Café (1) ») ; ouvrir sur la liste filtrée. |
| 11. Résultat attendu | Une ligne par sujet. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Estimé 5 s de lecture par ouverture du matin |
| 14. Complexité | S |
| 15. Risque de régression | Faible (règles de priorité inchangées) |
| 16. Critères de validation | Avec 15 établissements fictifs, ≤ 10 lignes au premier écran. |
| 17. Priorité · lot proposé | P3 · lot 4 |

### UX-29

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-29 |
| 2. Module | Socle (compte) |
| 3. Page et route | en-tête, toutes pages |
| 4. Composant / fichier | `src/app/(app)/layout.tsx (bouton LogOut h-9 w-9 à côté de l'avatar)` |
| 5. Problème actuel | La déconnexion est une icône de 36 px (31 px affichés à l'ordinateur) collée à l'avatar, en un clic, sans libellé à l'ordinateur ; sur téléphone elle est aussi dans l'en-tête à côté de l'avatar. |
| 6. Preuve | Captures ordi-accueil.webp, tel-accueil.webp. |
| 7. Profils impactés | Tous ; critique pour une tablette partagée |
| 8. Principe UX/UI | Prévention des erreurs, loi de Fitts (cibles dangereuses éloignées) |
| 9. Conséquences opérationnelles | Déconnexion involontaire en visant le profil ; reconnexion en plein service. |
| 10. Solution recommandée | Menu de l'avatar (Mon compte, Aide, Se déconnecter en toutes lettres) ; sur téléphone, la déconnexion reste en bas du tiroir (déjà fait v0.372) et quitte l'en-tête. |
| 11. Résultat attendu | Plus de déconnexion par erreur. |
| 12. Clics économisés | +1 clic pour se déconnecter (volontaire) |
| 13. Gain de temps | Reconnexions évitées (≈ 30 s chacune) |
| 14. Complexité | S |
| 15. Risque de régression | Faible (garder le bouton des applis des stores, règle du porteur du 12/12) |
| 16. Critères de validation | Aucune icône de déconnexion à moins de 48 px de l'avatar ; e2e déconnexion vert. |
| 17. Priorité · lot proposé | P2 · lot 2 |

### UX-30

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-30 |
| 2. Module | Finance |
| 3. Page et route | /finance/mon-argent |
| 4. Composant / fichier | `src/app/(app)/finance/mon-argent/page.tsx` |
| 5. Problème actuel | 8 cartes au même poids visuel, chacune avec 2 comparaisons et un lien « D'où vient ce chiffre ? » de 16 px ; libellé « Liquide » pour le coût des boissons. |
| 6. Preuve | Capture ordi-finance-mon-argent.webp, maquette m3. |
| 7. Profils impactés | Propriétaire, directeur |
| 8. Principe UX/UI | Hiérarchie visuelle, effet Von Restorff |
| 9. Conséquences opérationnelles | Le chiffre qui compte (bénéfice) ne ressort pas ; « Liquide » se lit comme « trésorerie ». |
| 10. Solution recommandée | Bénéfice et chiffre d'affaires en grand, les 6 autres en ligne compacte ; « Voir le calcul » en cible de 44 px ; « Boissons (coût) » au lieu de « Liquide ». Calculs inchangés (audit Finance déjà traité). |
| 11. Résultat attendu | Lecture en 5 secondes. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Estimé 5 s par consultation |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Mêmes chiffres au centime avant/après ; test de lecture « quel est mon bénéfice ? » < 5 s. |
| 17. Priorité · lot proposé | P3 · lot 4 |

### UX-31

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-31 |
| 2. Module | Achats |
| 3. Page et route | /achats/accueil (téléphone) |
| 4. Composant / fichier | `src/app/(app)/achats/accueil/*` |
| 5. Problème actuel | Titre « Bonjour. » de 48 px et carte « Démarrer » (étapes barrées) qui occupent le premier écran même quand le démarrage est fini ; à 320 px, la barre flottante du bas recouvre en partie le bouton « Ajouter » de Commander. |
| 6. Preuve | Captures tel-accueil (Achats), 320-achats-commander.webp. |
| 7. Profils impactés | Responsable achats, chef |
| 8. Principe UX/UI | Loi de Fitts, priorité au contenu |
| 9. Conséquences opérationnelles | Le geste du jour (commander, recevoir) descend sous la ligne de flottaison. |
| 10. Solution recommandée | Carte « Démarrer » masquée dès que les 3 étapes sont faites ; titre 28 px ; marge basse = hauteur de la barre + 16 px. |
| 11. Résultat attendu | Commander visible sans défiler. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Estimé 1 s |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | À 320 px aucun bouton recouvert par la barre ; carte masquée quand tout est fait. |
| 17. Priorité · lot proposé | P3 · lot 4 |

### UX-32

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-32 |
| 2. Module | RH & Planning |
| 3. Page et route | /planning (ordinateur) |
| 4. Composant / fichier | `src/app/(app)/planning/page.tsx` |
| 5. Problème actuel | Les alertes de la semaine (repos de 11 h non respecté…) sont en bas de la grille, hors écran dès qu'il y a plus de 3 salariés ; dans la grille, seul un « ▲ 4 » rouge les signale. |
| 6. Preuve | Capture ordi-planning.webp. |
| 7. Profils impactés | Directeur de restaurant, RH, inspecteur du travail |
| 8. Principe UX/UI | Visibilité, prévention des erreurs |
| 9. Conséquences opérationnelles | On publie un planning sans voir les alertes légales. |
| 10. Solution recommandée | Bandeau « 4 alertes · Voir » à côté de « Publier la semaine » ; à la publication, rappel non bloquant des alertes (le porteur planifie librement, règle du 08/12). |
| 11. Résultat attendu | Les alertes sont vues avant de publier. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Conformité |
| 14. Complexité | S |
| 15. Risque de régression | Faible (pas de blocage, règle du porteur respectée) |
| 16. Critères de validation | Alerte visible dans le premier écran à 1280 px. |
| 17. Priorité · lot proposé | P3 · lot 4 |

### UX-33

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-33 |
| 2. Module | Socle (ordinateur) |
| 3. Page et route | toutes |
| 4. Composant / fichier | `—` |
| 5. Problème actuel | Aucun raccourci clavier général (seuls le planning et le plan de salle en ont). |
| 6. Preuve | grep ctrlKey/metaKey : planning/grid.tsx, salle/floor-editor.tsx uniquement. |
| 7. Profils impactés | RH, comptable, contrôleur de gestion, responsable achats (usage ordinateur intensif) |
| 8. Principe UX/UI | Flexibilité et efficacité (Nielsen n°7) |
| 9. Conséquences opérationnelles | Utilisateurs experts ralentis. |
| 10. Solution recommandée | N = nouveau (dans la page), / ou Ctrl K = recherche (si UX-05), G puis H/R/A/F/M = aller au module, ? = aide des raccourcis. Rien d'obligatoire, rien de visible pour les autres. |
| 11. Résultat attendu | Navigation sans souris. |
| 12. Clics économisés | 1 à 3 par action |
| 13. Gain de temps | Estimé 2 s par action pour un utilisateur expert |
| 14. Complexité | S |
| 15. Risque de régression | Faible (ne pas capter les touches dans les champs) |
| 16. Critères de validation | Raccourcis inactifs dans input/textarea ; page d'aide listée. |
| 17. Priorité · lot proposé | P3 · lot 5 |

### UX-34

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-34 |
| 2. Module | Socle |
| 3. Page et route | toutes |
| 4. Composant / fichier | `—` |
| 5. Problème actuel | Ni favoris ni « récemment ouverts » (les favoris de menu du 04/12 ne sont plus visibles). |
| 6. Preuve | Aucun composant de favoris dans le shell actuel. |
| 7. Profils impactés | Directeur d'exploitation, comptable, RH |
| 8. Principe UX/UI | Reconnaissance, loi de Hick |
| 9. Conséquences opérationnelles | Les 3–4 pages qu'un utilisateur ouvre chaque jour restent à 2–3 clics. |
| 10. Solution recommandée | Sur l'accueil, sous « À faire », une ligne « Vos pages » = 4 dernières pages ouvertes (calculé, sans réglage). |
| 11. Résultat attendu | Pages du quotidien en 1 clic. |
| 12. Clics économisés | −1 à −2 clics |
| 13. Gain de temps | Estimé 3 s × 5 par jour |
| 14. Complexité | S |
| 15. Risque de régression | Faible (stocker par utilisateur, pas de données sensibles) |
| 16. Critères de validation | Liste limitée aux pages autorisées pour l'utilisateur. |
| 17. Priorité · lot proposé | P3 · lot 5 |

### UX-35

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-35 |
| 2. Module | Intelligence contextuelle |
| 3. Page et route | / |
| 4. Composant / fichier | `src/lib/home/todo.ts` |
| 5. Problème actuel | L'accueil « À faire » trie par importance mais pas par moment de la journée ni par rôle (un manager pendant le service et un directeur le matin voient la même logique). |
| 6. Preuve | src/lib/home/todo.ts (niveaux Urgent / Cette semaine / Quand vous avez le temps). |
| 7. Profils impactés | Directeur, manager, chef |
| 8. Principe UX/UI | Anticipation, charge cognitive |
| 9. Conséquences opérationnelles | Pendant le service, des tâches de bureau remontent. |
| 10. Solution recommandée | Règles explicables et affichées (« pendant le service : HACCP et équipe d'abord ») : avant 11 h = réceptions, commandes, relevés du matin ; 11-15 h et 18-23 h = HACCP, pointage, ruptures ; après 15 h = RH, Finance. Aucune IA payante, règles pures testées. |
| 11. Résultat attendu | Le bon geste au bon moment, toujours expliqué. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Estimé 5–10 s par ouverture |
| 14. Complexité | M |
| 15. Risque de régression | Faible (ordre seulement, aucune tâche masquée) |
| 16. Critères de validation | Tests purs sur l'ordre selon l'heure ; libellé « Trié pour le service du midi » visible. |
| 17. Priorité · lot proposé | P3 · lot 5 |

### UX-36

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-36 |
| 2. Module | Tests |
| 3. Page et route | — |
| 4. Composant / fichier | `tests/e2e/a11y.mjs` |
| 5. Problème actuel | Le test d'accessibilité automatique ne couvre que 18 pages, dont 6 aujourd'hui masquées (/reservations, /conformite, /documents, /connect…), à 2 tailles ; aucune mesure de taille de texte ni de cible. |
| 6. Preuve | tests/e2e/a11y.mjs. |
| 7. Profils impactés | Équipe de développement |
| 8. Principe UX/UI | Non-régression |
| 9. Conséquences opérationnelles | Les régressions visuelles et d'accessibilité passent sans alerte. |
| 10. Solution recommandée | Reprendre le parcours de cet audit (279 pages × 390/768/1440 px : axe, débordement, cibles, tailles) en test nocturne avec seuils ; coordination avec le lot 6 « tests » du fil code. |
| 11. Résultat attendu | Toute régression UX mesurée chaque nuit. |
| 12. Clics économisés | — |
| 13. Gain de temps | Qualité |
| 14. Complexité | M |
| 15. Risque de régression | Faible (temps de CI ≈ 10 min, hors PR) |
| 16. Critères de validation | Rapport nocturne ; échec si violation serious/critical ou texte < 12 px. |
| 17. Priorité · lot proposé | P2 · lot 1 |

### UX-37

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-37 |
| 2. Module | Sémantique |
| 3. Page et route | /menus (2 h1) |
| 4. Composant / fichier | `src/app/(app)/menus/page.tsx` |
| 5. Problème actuel | Deux titres de niveau 1 sur /menus. |
| 6. Preuve | Parcours : h1 = 2. |
| 7. Profils impactés | Lecteurs d'écran |
| 8. Principe UX/UI | WCAG 1.3.1 |
| 9. Conséquences opérationnelles | Structure ambiguë. |
| 10. Solution recommandée | Un seul h1. |
| 11. Résultat attendu | 1 h1 par page. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | — |
| 14. Complexité | S |
| 15. Risque de régression | Nul |
| 16. Critères de validation | Crawler : 1 h1 sur chaque page. |
| 17. Priorité · lot proposé | P4 · lot 1 |

### UX-38

| Champ | Contenu |
|---|---|
| 1. Identifiant | UX-38 |
| 2. Module | Planning |
| 3. Page et route | /planning |
| 4. Composant / fichier | `src/app/(app)/planning/page.tsx` |
| 5. Problème actuel | Bouton « ✍ Envoyer à signer » en secondaire à côté du primaire « Publier la semaine » et de 4 icônes sans libellé (statistiques, impression, « … »). |
| 6. Preuve | Capture ordi-planning.webp. |
| 7. Profils impactés | Manager |
| 8. Principe UX/UI | Loi de Hick, reconnaissance |
| 9. Conséquences opérationnelles | Icônes à deviner. |
| 10. Solution recommandée | Libellés courts sous les icônes à ≥ 1280 px ou menu « Plus » unique. |
| 11. Résultat attendu | Barre d'action lisible. |
| 12. Clics économisés | 0 |
| 13. Gain de temps | Apprentissage |
| 14. Complexité | S |
| 15. Risque de régression | Faible |
| 16. Critères de validation | Chaque bouton d'icône a un libellé visible ou est dans un menu nommé. |
| 17. Priorité · lot proposé | P4 · lot 4 |
