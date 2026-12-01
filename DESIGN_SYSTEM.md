# Design system ALTAIR — v2 « Ciel d'encre, papier clair »

Refonte du 01/12/2026. Références étudiées (Skello, Combo, Onrush) : on en garde les codes du SaaS moderne (interfaces aérées, grands titres, boutons nets, cartes douces, hiérarchie forte) sans en reprendre l'apparence. L'identité ALTAIR tient en quatre choix :

1. **L'encre marine** (`#0B1024`) : menu latéral et bandeaux d'accueil restent marine par dessin (classe `.ink`).
2. **Le papier clair** (`#F6F4EF`) : fond chaud, cartes blanches. Thème unique : le mode sombre a été retiré le 01/12/2026 à la demande du porteur.
3. **Le bleu Altaïr** (`#3550F0`) pour l'action, et **l'or de l'étoile** (`--aube`, `#E39A1C`) réservé aux repères (page active, maximum d'un graphique, pastille d'en-tête).
4. **Trois voix typographiques** : Plus Jakarta Sans (titres), Inter (interface et chiffres tabulaires), Instrument Serif italique (accroches : salutation, slogan). Polices libres (OFL), servies par l'application.

## Identité
- Emblème : aigle original aux ailes déployées. Fichiers : `src/components/brand/logo.tsx` (thémable), `public/brand/*`, favicon `src/app/icon.svg`.
- Mot-symbole : « ALTAIR » espacé (0,3 em) + « RESTAURANT OS ». Slogan : Tout voir. Tout comprendre. Tout anticiper.

## Jetons (`src/app/globals.css`)
| Jeton | Clair | Sombre | Usage |
|---|---|---|---|
| `--bg` | #F6F4EF | #070A18 | fond de page |
| `--surface` | #FFFFFF | #0E1327 | cartes |
| `--surface-2` / `--surface-3` | #F4F2EC / #EAE7DF | #141A33 / #1C2342 | survols, puits, pistes |
| `--field` | #FFFFFF | #0B1022 | fond de tous les champs |
| `--border` / `--border-strong` | #E4E0D6 / #CFC9BC | #222A4A / #323C63 | filets |
| `--text` / `--text-muted` | #0D1230 / #5A5F78 | #ECEEF8 / #98A1C0 | textes |
| `--accent` / `--accent-strong` | #3550F0 / #2338C8 | #4A63F5 / #3D54E0 | aplats, bordures, focus (blanc lisible dessus) |
| `--accent-text` | #2E46E0 | #93A5FF | liens et icônes (`text-accent`) |
| `--aube` | #E39A1C | #F2B34C | repères rares |
| `--success` `--warning` `--danger` `--info` `--demo` | AA sur fond et teintes | AA | textes d'état |
| `--*-solid` | | | aplats d'état (`bg-danger`…) : le blanc reste lisible |
| `--side-bg` | #0B1024 | #0A0E20 | menu latéral |

- **Rayons** : cartes 16 px (`--radius-card`), champs et boutons 10 px, pastilles et en-tête en pilule, bandeau d'accueil 24 px.
- **Ombres** : `shadow-xs` (cartes au repos), `shadow-card`, `shadow-pop` (survol, menus), `shadow-float` (tiroir, bandeau), `shadow-accent` (bouton principal).
- **Espacements** : grille de 4 px ; cartes 20–24 px ; 16 px entre cartes ; 32 px entre sections.
- **Typographie** : titre de page 26–30 px/700 ; titre de section 17 px/700 ; titre de carte 15 px/600 ; texte 14 px ; légende 12 px ; valeur d'indicateur 28 px/700 chiffres tabulaires.
- **Contrastes** : toutes les paires texte/fond ci-dessus sont ≥ 4,5:1 (calculées à la refonte).

## Mouvements
Courts et rares, tous coupés par `prefers-reduced-motion` : entrée de page (`.page-enter`, `src/app/(app)/template.tsx`), cascade des cartes (`.stagger`), soulèvement des cartes cliquables (`.lift`), barres du graphique (`.bar-grow`), ouverture des panneaux `<details>`, transitions de couleur 140 ms sur liens et boutons. Les valeurs chiffrées ne sont jamais animées en comptant : un chiffre affiché est toujours le chiffre exact.

## Composants (`src/components`)
`Button`/`buttonClass` (primaire, secondaire, fantôme, danger ; 40 et 32 px), `Card`/`CardTitle`, `Badge` (7 tons, sans bordure), `Input`, `Select`, `Label`, `FieldError`, `Alert` (avec pictogramme), `EmptyState`, `PageHeader`, `tableClass` (en-têtes teintés, survol de ligne),
`FigureCard` (valeur, évolutions en pastilles, statut, « D'où vient ce chiffre ? »), `MissingFigureCard`, `StatusBadge`, `RevenueChart`, `ScopeFilter`, `Sidebar` + `NavCollapse`, `SubNav`, `TabBar`, `ThemeToggle`.

Les champs écrits à la main (`<input>`, `<select>`, `<textarea>`) reçoivent le même fond, le même anneau de focus et la même flèche que `Input`/`Select` grâce aux règles de base de `globals.css`.

## Navigation
- Menu latéral : 216 px, repliable en **rail d'icônes de 64 px** (bouton en bas du menu, choix mémorisé sur l'appareil, `data-nav="rail"` sur `<html>`). Page active : fond éclairci + trait or à gauche.
- Téléphone : tiroir (86 % de la largeur, 280 px au plus) et barre d'onglets en bas.
- En-tête : sélecteur d'organisation, recherche, idées, notifications, thème, profil (pastille d'initiales), déconnexion.

## Règles
- Chaque KPI affiche son statut de donnée ; « DÉMO » sur toute donnée fictive ; bandeau violet sur toute organisation de démonstration.
- États obligatoires : chargement (`loading.tsx`), vide (`EmptyState`), erreur (`error.tsx`, `Alert`).
- Accessibilité : labels associés, `aria-live` sur résultats de formulaire, focus visible, navigation clavier, contrastes AA, pas de défilement horizontal de 390 à 1440 px.
- Un seul thème, clair, quel que soit le réglage de l'appareil. Aucune couleur écrite en dur dans un écran : tout passe par les jetons.
