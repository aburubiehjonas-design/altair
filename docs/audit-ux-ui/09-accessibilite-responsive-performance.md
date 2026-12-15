# Accessibilité, responsive et performance (mesures)

## 1. Accessibilité (WCAG 2.2 AA) — non conforme à ce jour
Ne pas déclarer ALTAÏR conforme : la mesure automatique ne couvre qu'environ 30 à 40 % des critères WCAG, et aucun test avec lecteur d'écran réel n'a été fait.

| Critère | Mesure | Statut |
|---|---|---|
| 1.4.4 Agrandissement | zoom bloqué au téléphone et à la tablette (axe meta-viewport « critique » sur 253 pages) | **Non conforme** (décision du porteur, UX-14) |
| 2.5.8 Taille des cibles (24 px) | 828 cibles < 24 px sur 7 161 au téléphone (11,6 %) ; axe target-size sur 2 pages ordinateur | **Non conforme** (UX-12) |
| 1.4.3 Contraste | 3 pages, 17 éléments (/haccp/visite-blanche, /rh/affichages, /ventes/analyse) | Partiel (UX-15) |
| 2.1.1 Clavier | zones défilantes non focalisables : 17 pages, 33 éléments (tableaux Finance, historique HACCP, paie, analyses) | Partiel (UX-15) |
| 4.1.2 Nom, rôle | 3 boutons sans nom, 1 champ sans libellé | Partiel (UX-15) |
| 1.3.1 Structure | /menus 2 h1 ; liste de définitions invalide /rh/masse-salariale | Partiel (UX-15, UX-37) |
| 1.4.1 Couleur seule | lien distingué par la couleur (/aide/applications) ; ailleurs les états ont pictogramme + texte | Partiel |
| 2.4.7 Focus visible | anneau de focus global (globals.css) | Conforme sur les pages vérifiées |
| 2.3.3 / réduction des animations | `prefers-reduced-motion` coupe les animations | Conforme (code) |
| Lecteur d'écran, focus des modales, graphiques | non testés | **Non vérifié** |

Détail par page : [donnees/axe.json](donnees/axe.json).

## 2. Lisibilité
Éléments de texte sous 12 px **affichés** (zoom compris) : 12 114 / 38 846 à l'ordinateur 1440 px (31 %), 8 670 / 38 902 au téléphone (22 %), 8 774 / 39 059 à la tablette 768 px (22 %). Pages les plus touchées : /finance/simulations, /instagram/statistiques, /clients/analyse, /facebook/statistiques, /finance/resultat, /banque.

## 3. Responsive
| Largeur | Débordement horizontal | Remarques (vérifié visuellement) |
|---|---|---|
| 320 px | 0 / 19 écrans | une seule catégorie visible dans l'en-tête ; barre flottante Achats proche de « Ajouter » |
| 390 px | 0 / 253 pages | catégories coupées ; Équipe en tableau ; planning 2 jours visibles |
| 430 px | 0 / 19 | idem 390 |
| 768 px tactile | 0 / 253 | mise en page téléphone élargie, correcte |
| 1024 px tactile | 0 / 19 | mise en page ordinateur avec tailles souris au doigt (UX-13) |
| 1280 px | 0 / 19 | bon ; zoom 0,85 rend les légendes à 9–10 px |
| 1440 px | 0 / 253 | bon ; zoom 0,875 |
| 1920 px | 0 / 19 | contenu limité à 1 600 px de large, bien centré |
Zones de sécurité iOS/Android : en-tête et barre du bas utilisent `env(safe-area-inset-*)` (code). Clavier virtuel, orientation paysage du téléphone : **non vérifiés**.

## 4. Performance réelle et perçue
| Écran | Local : TTFB / FCP / LCP | 4G lente simulée (à chaud) : FCP / LCP | CLS | Poids transféré |
|---|---|---|---|---|
| / | 78 / 176 / 480 ms | 236 / 568 ms | 0 | 67 Ko |
| /haccp | 37 / 164 / 164 | 240 / 240 | 0 | 66–73 Ko |
| /planning | 41 / 120 / 120 | 224 / 224 | 0 | 76–125 Ko |
| /achats/catalogue | 35 / 92 / 92 | 232 / 232 | 0 | 50–84 Ko |
| /finance/mon-argent | 25 / 100 / 100 | 260 / 260 | 0 | 75 Ko |
| /equipe | 22 / 84 / 84 | 264 / 264 | 0 | 60–64 Ko |
Navigation complète d'une page (jusqu'au réseau calme, Playwright) : médiane 0,9 s, 90 % sous 1,13 s, maximum 1,6 s (ordinateur). JavaScript statique : 5,6 Mo non compressés au total, plus gros fichier ≈ 146 Ko compressé. Pages lourdes en éléments : /banque/operations 2 387, /notifications/modeles 1 997, /finance/resultat 1 675 (UX-27 : pagination).
**Non mesuré** : premier chargement à froid sur un vrai téléphone, production altair.paris (non joignable depuis l'environnement d'audit), INP réel.
