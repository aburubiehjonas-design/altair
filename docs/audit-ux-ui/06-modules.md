# Rapport par module

Notes sur 100 selon la grille UX/UI de [02-methode-et-notation.md](02-methode-et-notation.md). Les points fonctionnels déjà traités par les audits de module (HACCP, RH, Achats, Finance) ne sont pas répétés. Pages : voir [03-inventaire-pages.md](03-inventaire-pages.md).

## Accueil « À faire » — 74/100 (vérifié visuellement, 3 profils)
- **Bien** : priorités Urgent / Cette semaine / Quand vous avez le temps, filtre « J'ai 15 min / 30 min / 1 h », bouton d'action par ligne, tâches qui disparaissent seules, mini-tuiles des modules avec compteur. Adapté au rôle (le gérant voit Planning dans sa barre, la lecture seule non).
- **À améliorer** : tâches répétées par établissement (UX-28) ; pas d'entrée Accueil dans le menu (UX-04) ; ordre indépendant de l'heure (UX-35) ; lignes de détail en 12–13 px affichées à 10–11 px.

## HACCP — 69/100 (42 pages visibles ; vérifié : du jour, relevés, nettoyage, étiquettes, historique ; tablette appairée non vérifiée)
- **Bien** : « HACCP du jour » centré sur UNE tâche avec un gros bouton, « Ensuite » listé, bouton « Enregistrer les relevés » fixe en bas, ± pour les températures négatives, retours hors ligne (audit H-12).
- **À améliorer** : navigation à 3 étages, 1 seule entrée à gauche (UX-01) ; au téléphone, la barre du bas est celle de l'Accueil (Résultat, Inventaire, Commandes) (UX-02) ; 1 bouton sans nom (/haccp/etiquettes), 1 champ sans libellé (/haccp/receptions/nouvelle), contraste insuffisant (/haccp/visite-blanche) (UX-15) ; tablette paysage en tailles souris (UX-13).

## RH & Planning — 64/100 (15 + 14 + 9 + 5 pages ; vérifié : planning, équipe, pointeuse, RH À faire)
- **Bien** : barre du bas propre au module, grille semaine claire à l'ordinateur, « Publier la semaine » en primaire, glisser-déposer, RH « À faire » chiffré.
- **À améliorer** : compteurs abrégés expliqués seulement au survol (UX-16) ; alertes légales hors écran (UX-32) ; planning au téléphone peu utilisable (UX-26, 63 cibles < 24 px) ; Équipe au téléphone = tableau coupé derrière 5 filtres (UX-25) ; « ✍ », « alerte(s) », icônes sans libellé (UX-20, 21, 38) ; /rh/affichages contraste et 4 827 px de haut.

## Achats — 66/100 (36 + 15 + 10 + 4 pages ; vérifié : accueil, commander, réceptions, inventaires, recettes)
- **Bien** : module déjà reconçu (audit Achats lots 1-2) : 7 gestes à gauche, accueil « Démarrer », tuiles larges, barre du bas propre.
- **À améliorer** : onglets de pages et de filtres mélangés (UX-06) ; « Fournisseurs et prix » ouvre 2 niveaux d'onglets (UX-07) ; « Menu » central ambigu (UX-02) ; à 320 px la barre flottante recouvre une partie de « Ajouter » (UX-31) ; bouton sans nom dans Commander (UX-15).

## Finance — 60/100 (17 + 9 + 8 pages ; vérifié : mon argent, factures, trésorerie)
- **Bien** : « En bref » en phrases, statut Estimation/Démo, « D'où vient ce chiffre ? », barre du bas propre (audit F-11).
- **À améliorer** : entrées à gauche et onglets en double (UX-07) ; filtres avec « Appliquer » et dates en format navigateur (UX-23, UX-24) ; 8 cartes au même poids, « Liquide » (UX-30) ; pages les plus longues de l'application (/banque/operations 13 336 px, /finance/resultat 10 222 px) (UX-27) ; 9 pages avec tableau défilant non focalisable (UX-15) ; /finance/simulations 68 % de textes < 12 px.

## Marketing — 61/100 (≈ 60 pages : affichage, ma carte, reputation, instagram, facebook, clients, whatsapp… ; vérifié : affichage, ma carte, avis)
- **Bien** : Affichage = phrase → affiche (très bon modèle « zéro saisie »), galerie de modèles visuelle.
- **À améliorer** : 12 entrées à gauche + 15 onglets dans Google (UX-01) ; barre du bas d'un autre métier (UX-02) ; 32 émojis sur /reputation, 25 sur /calendrier-marketing (UX-21) ; statistiques Instagram/Facebook 55–61 % de texte < 12 px (UX-11).

## Réglages et administration — 57/100 (7 pages administration + profil ; vérifié)
- **À améliorer** : « Mon compte » en tête de « Structure et administration », page de 6 765 px au téléphone, 203 éléments cliquables (UX-08) ; membres : 75 cibles < 24 px sur /administration/membres/[id] ; journal d'audit : 51 cibles de 16 px « Avant / après » (UX-12).

## Socle (menus, en-tête, barre du bas, composants) — 61/100
- **Bien** : 0 débordement horizontal sur 279 pages × 3 tailles, chargement < 0,3 s, CLS 0, états vides partout, bannières d'état (assistance, fermeture), zones de sécurité iPhone prises en compte (env(safe-area-inset-*)).
- **À améliorer** : UX-01 à UX-04, UX-09 à UX-12, UX-14, UX-17 à UX-19, UX-22, UX-29.

## Modules masqués (98 pages)
Réservations, Clientèle hors Marketing, Service du jour, Pilotage, Maintenance, Conformité, Documents, Automatisations, Intégrations, Configuration : **non audités** (masqués par décision du porteur, à ne pas réactiver). Quand l'un revient, lui appliquer la même règle de navigation et le même parcours de mesure (`outils/crawl.mjs` avec `ALTAIR_SIDES_VISIBLE`).
