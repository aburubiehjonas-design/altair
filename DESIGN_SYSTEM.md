# Design system ALTAIR — v3 « Ivoire, rouge pâle et bordeaux »

Direction artistique du 01/12/2026 (demande du porteur) : la clarté et la douceur des outils de planning modernes (interfaces aérées, menu clair, cartes très arrondies, typographie amicale), avec une palette et un emblème propres à ALTAIR. Le prénom Altaïr est celui du fils du porteur ; la palette évoque un univers d'aventure historique (ivoire, bordeaux, anthracite, or) **sans reprendre aucun logo, insigne, police ni élément d'une marque existante**. L'identité tient en quatre choix :

1. **L'ivoire** (`#FAF7F2`) forme le fond chaud sous les cartes et le menu latéral blancs.
2. **Le rouge pâle** (`#FAE7E5`) repère les sélections et accompagne les pictogrammes. Le **bordeaux** (`#8F353C`) marque les actions et les liens.
3. **L'encre chaude** (`#2A1D20`) porte le texte courant. L'anthracite (`#1F1A1B`) reste la couleur des bandeaux d'accueil (classe `.ink`) et l'or de l'étoile (`--aube`, `#B8862F`) souligne les repères rares.
4. **Trois voix typographiques** : Plus Jakarta Sans (titres), Inter (interface et chiffres tabulaires), Instrument Serif italique (accroches). Polices libres (OFL), servies par l'application.

## Identité
- Emblème : dessin original, un aigle en vol qui porte une étoile à quatre branches (Altaïr est l'étoile la plus brillante de la constellation de l'Aigle). Ailes anthracite, corps bordeaux, étoile or. Fichiers : `src/components/brand/logo.tsx` (jetons `--logo-wing`, `--logo-body`, `--logo-star`), `public/brand/*` (icône d'application : aigle ivoire et étoile or sur fond bordeaux), favicon `src/app/icon.svg`.
- Mot-symbole : « ALTAIR » espacé (0,3 em) + « RESTAURANT OS ». Slogan : Tout voir. Tout comprendre. Tout anticiper.

## Jetons (`src/app/globals.css`)
| Jeton | Valeur | Zone « encre » | Usage |
|---|---|---|---|
| `--bg` | #FAF7F2 | #1F1A1B (`--side-bg`) | fond de page |
| `--surface` | #FFFFFF | #2A2425 | cartes, menu latéral |
| `--surface-2` / `--surface-3` | #F7F1EA / #EEE6DB | voiles blancs 6 % / 10 % | survols, puits, pistes |
| `--border` / `--border-strong` | #E9DFD5 / #D4C3B9 | voiles blancs | filets |
| `--text` / `--text-muted` | #2A1D20 / #675B58 | #F7F2EA / #BDB2AB | textes |
| `--accent` / `--accent-strong` | #8F353C / #7D1426 | #B82A41 / #7D1426 | actions et survols |
| `--accent-text` | #8F353C | #F2AAB4 | liens et icônes (`text-accent`) |
| `--accent-soft` | #FAE7E5 | rouge à 20 % | sélections, pastilles et pictogrammes |
| `--ring` | #9A5359 | rose à 70 % | contour de focus clavier |
| `--aube` | #B8862F | #DCAE5A | repères rares |
| `--danger` | #A8330A | #FF9A7A | erreurs : rouge orangé, distinct du bordeaux de la marque |
| `--success` `--warning` `--info` `--demo` | AA sur fond et teintes | AA | textes d'état |
| `--*-solid` | | | aplats d'état (`bg-danger`…) : le blanc reste lisible |

- **Rayons** : cartes 20 px (`--radius-card`), champs et boutons 12 px, pastilles et en-tête en pilule, bandeau d'accueil 24 px.
- **Ombres** : `shadow-xs` (cartes au repos), `shadow-card`, `shadow-pop` (survol, menus), `shadow-float` (tiroir, bandeau), `shadow-accent` (bouton principal). Teinte chaude.
- **Espacements** : grille de 4 px ; cartes 20–24 px ; 16 px entre cartes ; 32 px entre sections.
- **Typographie** : titre de page 26–30 px/700 ; titre de section 17 px/700 ; titre de carte 15 px/600 ; texte 14 px ; légende 12 px ; valeur d'indicateur 28 px/700 chiffres tabulaires.
- **Contrastes** : paires texte/fond ≥ 4,5:1, vérifiées par `pnpm test:a11y`.

## Mouvements
Courts et rares, tous coupés par `prefers-reduced-motion` : entrée de page (`.page-enter`, `src/app/(app)/template.tsx`), cascade des cartes (`.stagger`), soulèvement des cartes cliquables (`.lift`), barres du graphique (`.bar-grow`), ouverture des panneaux `<details>`, transitions de couleur 140 ms sur liens et boutons. Les valeurs chiffrées ne sont jamais animées en comptant : un chiffre affiché est toujours le chiffre exact.

## Composants (`src/components`)
`Button`/`buttonClass` (primaire, secondaire, fantôme, danger ; 40 et 32 px), `Card`/`CardTitle`, `Badge` (7 tons, sans bordure), `Input`, `Select`, `Label`, `FieldError`, `Alert` (avec pictogramme), `EmptyState`, `PageHeader`, `tableClass` (en-têtes teintés, survol de ligne),
`FigureCard` (valeur, évolutions en pastilles, statut, « D'où vient ce chiffre ? »), `MissingFigureCard`, `StatusBadge`, `RevenueChart`, `ScopeFilter`, `Sidebar` + `NavCollapse`, `SubNav`, `TabBar`.

Les champs écrits à la main (`<input>`, `<select>`, `<textarea>`) reçoivent le même fond, le même anneau de focus et la même flèche que `Input`/`Select` grâce aux règles de base de `globals.css`.

## Navigation
- Le menu latéral mesure 216 px et se replie en **rail d'icônes de 64 px**. Le bouton se trouve en bas du menu et le choix est mémorisé sur l'appareil (`data-nav="rail"` sur `<html>`). L'entrée active combine un fond rouge pâle, un libellé et un trait bordeaux.
- Téléphone : tiroir (86 % de la largeur, 280 px au plus) et barre d'onglets en bas.
- En-tête : sélecteur d'organisation, recherche, idées, notifications, thème, profil (pastille d'initiales), déconnexion.

## Règles
- Chaque KPI affiche son statut de donnée ; « DÉMO » sur toute donnée fictive ; bandeau violet sur toute organisation de démonstration.
- États obligatoires : chargement (`loading.tsx`), vide (`EmptyState`), erreur (`error.tsx`, `Alert`).
- Accessibilité : labels associés, `aria-live` sur résultats de formulaire, focus visible, navigation clavier, contrastes AA, pas de défilement horizontal de 390 à 1440 px.
- Un seul thème, clair, quel que soit le réglage de l'appareil. Aucune couleur écrite en dur dans un écran : tout passe par les jetons.
