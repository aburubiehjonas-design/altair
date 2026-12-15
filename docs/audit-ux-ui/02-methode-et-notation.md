# Méthode d'audit et notation

## 1. Méthode
1. **Inventaire automatique** des 430 fichiers `page.tsx` (`outils/inventory.ts`) : route, groupe (application, site, hors application), état visible ou masqué calculé par la vraie règle `pathHidden` de `src/lib/modules/packs.ts`, et comptages statiques (tailles de texte, couleurs en dur, émojis, tableaux, formulaires).
2. **Lancement réel** : build de production v0.462 (`pnpm build`, `next start`), PostgreSQL 16 local, migrations, organisation fictive `is_demo` créée par `scripts/seed-demo.ts`. Aucune donnée réelle, aucune connexion à la production.
3. **Parcours automatique** (`outils/crawl.mjs`, Playwright + Chromium) des 279 pages visibles, connecté en propriétaire de démonstration, à 1440 × 900 (souris), 390 × 844 (téléphone tactile) et 768 × 1024 (tablette tactile). Pour chaque page : statut HTTP, redirection, temps jusqu'au réseau calme, hauteur, nombre de mots et d'éléments, nombre de titres h1, débordement horizontal, cibles interactives < 24 et < 44 px (taille réellement affichée, zoom compris), éléments de texte < 12 px affichés, axe-core (wcag2a, 2aa, 21a, 21aa, 22aa), erreurs console, capture.
4. **Cibles tactiles précises** (`outils/targets.mjs`) : au téléphone, seulement les éléments visibles du contenu, de l'en-tête et de la barre du bas (le tiroir fermé est exclu), liens en ligne dans un paragraphe exemptés (exception WCAG 2.5.8).
5. **Tailles d'écran** (`outils/sizes.mjs`) : 19 écrans clés à 320, 430, 1024 (tactile), 1280 et 1920 px.
6. **Navigation mesurée** (`outils/navcount2.mjs`) : entrées de la colonne + onglets de chaque page d'entrée (`donnees/navigation.json`).
7. **Vitesse** (`outils/vitals.mjs`) : TTFB, FCP, LCP, CLS et poids transféré sur 6 écrans, en local puis en 4G lente simulée (150 ms, 1,6 Mbit/s), application déjà en cache.
8. **Profils** : propriétaire, gérant limité au Café, lecture seule (menus, barre du bas, accueil).
9. **Lecture experte** des captures et du code (shell, navigation, primitives, globals.css, DESIGN_SYSTEM.md) avec les principes : Fitts, Hick, Jakob, Miller, Tesler, Gestalt, Von Restorff, divulgation progressive, reconnaissance > mémorisation, 10 heuristiques de Nielsen, WCAG 2.2 AA.
10. **Réutilisation** des audits récents (HACCP, RH, Achats du 14/12, Finance et code du 15/12, base de données du 15/12) : leurs constats corrigés ne sont pas refaits ; seul le transversal (navigation, design system, accessibilité, tactile, cohérence) est traité ici.

Distinction systématique : **vérifié visuellement** (capture regardée), **vérifié techniquement** (mesure ou code), **non vérifié** (voir [11-couverture-et-limites.md](11-couverture-et-limites.md)).

## 2. Grille de notation
15 critères notés sur 10, total ramené sur 100 (somme ÷ 1,5). Une note ≥ 8 exige une mesure qui le prouve ; une note ≤ 5 correspond à un défaut mesuré sur une grande partie des pages. Les notes de cet audit **ne sont pas comparables** aux notes des audits de module (HACCP 71, RH 69, Achats 65, Finance 62), qui notaient surtout la couverture fonctionnelle et la conformité métier ; ici seules l'expérience et l'interface comptent.

| Critère | Global | Accueil | HACCP | RH & Planning | Achats | Finance | Marketing | Réglages | Socle (menus) |
|---|---|---|---|---|---|---|---|---|---|
| Expérience utilisateur | 6,5 | 8 | 7,5 | 7 | 7 | 6,5 | 6,5 | 5,5 | 6,5 |
| Qualité de l'interface | 7 | 7,5 | 7 | 6,5 | 6,5 | 6,5 | 7 | 6 | 7 |
| Ergonomie cognitive | 6 | 8 | 7 | 6 | 6,5 | 6 | 6 | 5 | 5,5 |
| Ergonomie tactile | 5,5 | 6 | 6,5 | 5 | 6 | 5 | 5,5 | 5 | 5,5 |
| Navigation | 5 | 6 | 5 | 5,5 | 5 | 4,5 | 4,5 | 5 | 4,5 |
| Architecture de l'information | 5 | 7,5 | 6 | 6 | 5,5 | 5 | 5 | 4,5 | 5 |
| Rapidité d'exécution | 6,5 | 8 | 7,5 | 7 | 7 | 6,5 | 6,5 | 6 | 6,5 |
| Productivité | 6 | 7,5 | 7 | 7 | 7 | 6 | 6,5 | 5,5 | 5,5 |
| Accessibilité | 5 | 5,5 | 5 | 4,5 | 5 | 4 | 5 | 5 | 4,5 |
| Responsive | 7 | 8 | 7,5 | 6,5 | 7 | 6 | 7 | 6,5 | 7,5 |
| Cohérence graphique | 6 | 7 | 6,5 | 6 | 6 | 6 | 5,5 | 6 | 6 |
| Performance | 8,5 | 9 | 8,5 | 8,5 | 8,5 | 8 | 8 | 8 | 9 |
| Prévention des erreurs | 6,5 | 7 | 7,5 | 7 | 7 | 7 | 6,5 | 6,5 | 6 |
| Facilité d'apprentissage | 6 | 8 | 7 | 6 | 6,5 | 5,5 | 6 | 5 | 5,5 |
| Adaptation aux métiers | 7,5 | 8 | 8,5 | 8 | 8 | 7 | 6,5 | 6 | 7 |
| **Note /100** | **63** | **74** | **69** | **64** | **66** | **60** | **61** | **57** | **61** |

## 3. Justification courte des notes basses et hautes
- **Performance 8,5** : TTFB 22–78 ms en local, FCP ≤ 264 ms et LCP ≤ 568 ms en 4G lente à chaud, CLS 0 ; non noté 10 car le premier chargement à froid et les pages lourdes (/banque/operations 2 387 éléments) n'ont pas été mesurés en conditions réelles.
- **Responsive 7** : 0 débordement horizontal mesuré (très bon), mais tableaux d'ordinateur au téléphone (Équipe), en-tête coupé, tablette paysage en tailles souris.
- **Accessibilité 5** : zoom bloqué (WCAG 1.4.4), 11,6 % des cibles < 24 px, 31 % de texte < 12 px à l'ordinateur, 26 pages (34 mesures page × taille) avec une violation axe sérieuse ou critique hors zoom ; mais libellés, focus et contrastes de base corrects sur l'essentiel des pages.
- **Navigation 5** : trois logiques, 132 onglets, pages dupliquées, pas d'Accueil dans le menu, recherche orpheline.
- **Adaptation aux métiers 7,5** : vocabulaire de restaurant, HACCP du jour, barre par module pour RH/Achats/Finance, accès contrôleur ; limité par la lisibilité en conditions de rush.
- **Accueil 74** : meilleure page de l'application (priorités, temps disponible, actions directes) ; perd des points sur les doublons par établissement et la lisibilité.
- **Réglages 57** : page Structure de 6 765 px qui mélange compte personnel et sociétés.

## 4. Calcul des notes cibles
Chaque lot améliore des critères identifiés (ex. lot 1 : accessibilité +2, tactile +2, cognitive +0,5, cohérence +0,5 → +5 à +6 points). Les estimations sont prudentes et seront remesurées avec les mêmes scripts après chaque lot ; une note n'est jamais relevée sans nouvelle mesure.
