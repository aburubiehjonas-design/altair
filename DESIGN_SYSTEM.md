# Design system ALTAIR — v4 « Aigle tricolore »

Direction artistique du 05/12/2026 (demande du porteur) : un site **minimaliste, simple et épuré**, aéré comme les outils de commande modernes (cadre ivoire, grand panneau de contenu clair, cartes blanches très arrondies, titres francs), avec les couleurs et la voix du **logo ALTAIR fourni par Jonas**. On reprend la clarté et la mise en page des références montrées, jamais leur nom, logo, illustrations ni palette exacte.

1. **L'ivoire** du logo : `#F4F0E6` pour le cadre (menu, catégories), `#FBF9F4` pour le panneau de contenu (`--canvas`), blanc pour les cartes.
2. **Le bleu marine** du logo (`#0C3974`) marque les actions, les liens et la sélection (bleu pâle `#E4EBF6`) ; l'encre marine (`#13213F`) porte le texte ; les bandeaux d'accueil (`.ink`) sont en marine profond (`#0B2147`).
3. **Le rouge** du logo (`#C42F33`, `--aube`) reste rare : pastilles de notification, repères de titre. Les erreurs gardent un rouge orangé distinct (`--danger`).
4. **Deux voix** : Outfit (titres, menu, boutons : géométrique et arrondie comme le mot « ALTAIR ») et Inter (texte, chiffres tabulaires). Polices libres (OFL), servies par l'application.
5. **Une petite couleur par catégorie** (`--mod-*` et `--mod-*-soft`) sur les pictogrammes du menu et des catégories : Mon espace ardoise, Pilotage marine, HACCP vert, RH & Planning violet, Achats orange, Finance vert d'eau, Salle & clients framboise, Marketing ocre, Réglages gris bleu. Texte AA sur sa teinte pâle.

## Identité
- Logo : `public/brand/altair-mark.svg` (carré), `altair-wordmark.svg` (mot), `altair-logo.svg` (les deux), redessinés en vectoriel depuis le fichier fourni. Composants `AltairMark` et `AltairWordmark` (`src/components/brand/logo.tsx`) ; le mot prend la couleur du texte (marine sur clair, clair sur « encre »).
- Favicon et icônes : `src/app/favicon.ico` (16/32/48), `src/app/icon.svg`, `public/brand/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (fond marine plein), `apple-touch-icon.png`.
- Slogan : Tout voir. Tout comprendre. Tout anticiper.

## Jetons (`src/app/globals.css`)
| Jeton | Valeur | Zone « encre » | Usage |
|---|---|---|---|
| `--bg` | #F4F0E6 | #0B2147 (`--side-bg`) | cadre : menu, catégories |
| `--canvas` | #FBF9F4 | | panneau de contenu |
| `--surface` | #FFFFFF | #13305F | cartes, entrée active du menu |
| `--surface-2` / `--surface-3` | #F2EEE4 / #E8E3D6 | voiles blancs | survols, puits, pistes |
| `--border` / `--border-strong` | #E5DFD0 / #CDC5B2 | voiles blancs | filets |
| `--text` / `--text-muted` | #13213F / #566079 | #F8F5EC / #B9C3D8 | textes |
| `--accent` / `--accent-strong` | #0C3974 / #082A57 | #C42F33 | actions et survols |
| `--accent-soft` | #E4EBF6 | rouge à 20 % | sélections |
| `--aube` | #C42F33 | #FF8F8A | rares repères (rouge du logo) |
| `--mod-<catégorie>` / `-soft` | voir globals.css | | pictogrammes par catégorie |
| `--danger` `--success` `--warning` `--info` `--demo` | AA | AA | états |

 | #FAE7E5 | rouge à 20 % | sélections, pastilles et pictogrammes |
| `--ring` | #9A5359 | rose à 70 % | contour de focus clavier |
| `--aube` | #B8862F | #DCAE5A | repères rares |
| `--danger` | #A8330A | #FF9A7A | erreurs : rouge orangé, distinct du bordeaux de la marque |
| `--success` `--warning` `--info` `--demo` | AA sur fond et teintes | AA | textes d'état |
| `--*-solid` | | | aplats d'état (`bg-danger`…) : le blanc reste lisible |

- **Rayons** : cartes 20 px (`--radius-card`), champs et boutons 12 px, pastilles et en-tête en pilule, bandeau d'accueil 24 px.
- **Ombres** : `shadow-xs` (cartes au repos), `shadow-card`, `shadow-pop` (survol, menus), `shadow-float` (tiroir, bandeau), `shadow-accent` (bouton principal). Teinte chaude.
- **Espacements** : grille de 4 px ; cartes 20–24 px ; 16 px entre cartes ; 32 px entre sections.
- **Typographie** : titre de page 26–30 px/700 ; titre de section 17 px/700 ; titre de carte 15 px/600 ; texte 14 px ; légende 12 px ; valeur d'indicateur 28 px/700 chiffres tabulaires.
- **Plancher de lecture (v0.475, ADR-291)** : trois petites tailles seulement, `text-xs` (12), `text-meta` (13), `text-sm` (14) ; jamais `text-[9–13px]`. Sur ordinateur, elles restent à 12 / 12,5 / 13 px réels malgré le zoom de densité. Contrôlé par `pnpm test:a11y` (échec sous 12 px affichés).
- **Au doigt (v0.475)** : sur `pointer: coarse` (téléphone, tablette), boutons 48 px (petits 44), champs 48, toute cible 44 × 44 au moins, cases 24 px ; `data-dense` exclut une grille dense, `data-touch-halo` garde une pastille de 24 px avec une zone de 44 px.
- **Contrastes** : paires texte/fond ≥ 4,5:1, vérifiées par `pnpm test:a11y`.

## Mouvements
Courts et rares, tous coupés par `prefers-reduced-motion` : entrée de page (`.page-enter`, `src/app/(app)/template.tsx`), cascade des cartes (`.stagger`), soulèvement des cartes cliquables (`.lift`), barres du graphique (`.bar-grow`), ouverture des panneaux `<details>`, transitions de couleur 140 ms sur liens et boutons. Les valeurs chiffrées ne sont jamais animées en comptant : un chiffre affiché est toujours le chiffre exact.

## Composants (`src/components`)
`Button`/`buttonClass` (primaire, secondaire, fantôme, danger ; 40 et 32 px), `Card`/`CardTitle`, `Badge` (7 tons, sans bordure), `Input`, `Select`, `Label`, `FieldError`, `Alert` (avec pictogramme), `EmptyState`, `PageHeader`, `tableClass` (en-têtes teintés, survol de ligne),
`FigureCard` (valeur, évolutions en pastilles, statut, « D'où vient ce chiffre ? »), `MissingFigureCard`, `StatusBadge`, `RevenueChart`, `ScopeFilter`, `Sidebar` + `SideTools` + `CategoryBar` + `NavCollapse`, `SubNav` (sous-pages : colonne de gauche à l'ordinateur, bouton « Page ▾ » au téléphone), `FilterChips` (filtres d'une liste, jamais pour changer de page), `TabBar`.

Les champs écrits à la main (`<input>`, `<select>`, `<textarea>`) reçoivent le même fond, le même anneau de focus et la même flèche que `Input`/`Select` grâce aux règles de base de `globals.css`.

## Navigation
- **Catégories en haut** (`CategoryBar`) : un clic ouvre la première page de la catégorie. Seules les catégories qui ont au moins une page accessible s'affichent (droits, offres et interrupteurs de `navigationFor`). Règles : `src/lib/shell/categories.ts`.
- **Colonne de gauche** (264 px, repliable en rail de 72 px) : logo ; juste dessous les outils (organisation, recherche, « Une idée ? Un souci ? », notifications, nouveautés, démonstration, plateforme) ; puis les pages de la catégorie active, chacune avec sa pastille de couleur ; le compte et la déconnexion en bas. Rien en haut à droite.
- Téléphone : logo et catégories qui défilent en haut, barre d'onglets en bas, tiroir avec les outils et toutes les catégories.
- Chargement : logo qui respire et barre qui glisse (`loading.tsx`), seulement si la page tarde.

## Règles
- Chaque KPI affiche son statut de donnée ; « DÉMO » sur toute donnée fictive ; bandeau violet sur toute organisation de démonstration.
- États obligatoires : chargement (`loading.tsx`), vide (`EmptyState`), erreur (`error.tsx`, `Alert`).
- Accessibilité : labels associés, `aria-live` sur résultats de formulaire, focus visible, navigation clavier, contrastes AA, pas de défilement horizontal de 390 à 1440 px.
- Un seul thème, clair, quel que soit le réglage de l'appareil. Aucune couleur écrite en dur dans un écran : tout passe par les jetons.
