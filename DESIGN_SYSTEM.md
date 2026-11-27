# Design system ALTAIR

## Identité
- Emblème : aigle original aux ailes déployées, géométrique (rémiges étagées), corps bleu électrique, tête argent au bec bleu. Fichiers : `src/components/brand/logo.tsx` (thémable), `public/brand/altair-mark.svg`, `public/brand/altair-app-icon.svg`, favicon `src/app/icon.svg`.
- Mot-symbole : « ALTAIR » espacé (tracking 0,32 em) + « RESTAURANT OS ».
- Slogan : Tout voir. Tout comprendre. Tout anticiper.

## Jetons (CSS, `src/app/globals.css`)
| Jeton | Sombre | Clair | Usage |
|---|---|---|---|
| --bg | #05070D noir profond | #F5F7FB | fond |
| --surface | #0B1120 bleu nuit | #FFFFFF | cartes |
| --surface-2/3 | #111A2E / #18233B | #F0F3F8 / #E6EBF3 | champs, survol |
| --border | #1E2A44 | #DDE3EC | bordures |
| --text | #E8EDF5 | #0A1022 | texte |
| --text-muted | #8A9AB5 | #56637D | texte secondaire |
| --silver | #A9B8CC | #6E7F99 | argent métallique |
| --accent | #2F7BFF bleu électrique | #1F5FE0 | actions, focus |
| --success / --warning / --danger / --info | | | états |
| --demo | #C07CFF | #7B2FD0 | marquage démonstration |

Typographie : Inter, chiffres tabulaires (`.num`). Rayon des cartes 14 px. Animations : apparition 280 ms, désactivées si `prefers-reduced-motion`.

## Composants (`src/components`)
`Button`, `Card`/`CardTitle`, `Badge` (7 tons), `Input`, `Select`, `Label`, `FieldError`, `Alert`, `EmptyState`, `PageHeader`, `tableClass`,
`FigureCard` (KPI + panneau « D'où vient ce chiffre ? »), `MissingFigureCard`, `StatusBadge`, `RevenueChart` (SVG), `ScopeFilter`, `Sidebar`, `ThemeToggle`.

## Règles
- Chaque KPI affiche son statut de donnée ; « DÉMO » sur toute donnée fictive ; bandeau violet sur toute organisation de démonstration.
- États obligatoires : chargement (`loading.tsx`), vide (`EmptyState`), erreur (`error.tsx`, `Alert`).
- Accessibilité : labels associés, `aria-live` sur résultats de formulaire, focus visible, navigation clavier, contrastes AA visés, pas de défilement horizontal à 390 px.
- Mode sombre par défaut, mode clair complet, choix mémorisé localement.
