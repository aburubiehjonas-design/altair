# Design system ALTAIR — v4 « Aigle tricolore »

Référence unique, réécrite au lot 3 de l'audit UX (v0.516, 16/12/2026) à partir des jetons réels de `src/app/globals.css`. Un test (`tests/unit/design-system-doc.test.ts`) vérifie que chaque couleur citée ici existe dans `globals.css`. À tenir à jour à chaque lot.

Direction artistique (porteur, 05/12/2026) : minimaliste, simple et épuré, aux couleurs du logo ALTAIR. Un seul thème, **clair**, quel que soit le réglage de l'appareil (porteur, 01/12/2026). On reprend la clarté des références montrées, jamais leur nom, logo, illustrations ni palette.

## Identité
- Logo : `public/brand/altair-mark.svg`, `altair-wordmark.svg`, `altair-logo.svg` ; composants `AltairMark`, `AltairWordmark` (`src/components/brand/logo.tsx`).
- Favicon et icônes : `src/app/favicon.ico`, `src/app/icon.svg`, `public/brand/icon-*.png`, `apple-touch-icon.png`.
- Polices : Outfit (titres, menu, boutons) et Inter (texte, chiffres tabulaires), libres (OFL), servies par l'application.
- Icônes : **lucide-react uniquement**. Pas d'émoji comme icône (UX-21) ; une étoile « ★ » reste permise dans un texte ou une option de liste (note d'avis).

## Couleurs de base (`:root`)
| Jeton | Valeur | Usage |
|---|---|---|
| `--bg` | #f4f0e6 | cadre : menu, catégories |
| `--canvas` | #fbf9f4 | panneau de contenu |
| `--surface` | #ffffff | cartes |
| `--surface-2` / `--surface-3` | #f2eee4 / #e8e3d6 | survols, puits, pistes |
| `--border` / `--border-strong` | #e5dfd0 / #cdc5b2 | filets |
| `--text` / `--text-muted` | #13213f / #566079 | textes (`text-fg`, `text-muted`) |
| `--accent` / `--accent-strong` / `--accent-soft` | #0c3974 / #082a57 / #e4ebf6 | actions, liens, sélections |
| `--aube` | #c42f33 | rouge du logo : rares repères, pastilles de notification |
| `--success` `--warning` `--danger` `--info` `--demo` | #19613a, #8a5200, #a8330a, #1b5fa8, #7429c9 | états (texte AA) ; `bg-success`… donne l'aplat |
| `--ring` | #3a62a3 | contour de focus clavier |
| `--side-bg` | #0b2147 | bandeaux « encre » |
| `--mod-<catégorie>` / `-soft` | voir `globals.css` | une petite couleur par catégorie du menu |

## Palette d'état (UX-18)
Les nuances des feux et pastilles (planning, présence, HACCP, contrôle, météo, borne) sont nommées une fois dans le bloc `@theme` : `ok` (#1f6b3a), `ok-soft` (#d9eedd), `ok-ink` (#1f4d2e), `ko` (#a3242a), `ko-bright` (#c0262d), `ko-soft` (#f8d5d6), `wait` (#d9930d), `wait-ink` (#8a5a00), `wait-soft` (#fff6e8), `wait-line` (#f3d9ae), `rust` (#9a4a12), `rust-soft` (#fbe3c8), `navy-2` (#0c2d5e), `navy-3` (#3e6aa8), `navy-soft` (#c9d8ee), `navy-mist` (#eaf0fa), `sky` (#2f6db5), `violet` (#6b5bb5), `coal` (#1d1a1b), `stone` (#b4b4b8)… S'utilisent comme toute couleur Tailwind : `bg-ok-soft text-ok`, `bg-coal/45`. Liste complète dans `globals.css`.

## Échelle des textes
| Classe | Taille | Usage |
|---|---|---|
| `text-xs` | 12 px | légendes, badges (plancher : rien en dessous) |
| `text-meta` | 13 px | métadonnées, libellés de champ |
| `text-sm` | 14 px | texte des formulaires et tableaux |
| `text-body` | 15 px | texte courant des listes et cartes |
| `text-base` / `text-lead` | 16 / 17 px | titre de carte, chiffre secondaire |
| `text-lg` `text-xl` | 18 / 20 px | sous-titres |
| `text-h3` `text-2xl` `text-h2` `text-h1` | 22 / 24 / 26 / 28 px | titres de page et gros chiffres |
| `text-3xl` `text-display` `text-4xl` | 30 / 34 / 36 px | chiffre phare |
| `text-hero` `text-hero-lg` | 46 / 54 px | site public, horloge de borne |

Sur ordinateur, `text-xs`, `text-meta` et `text-sm` restent à 12 / 12,5 / 13 px réels malgré le zoom de densité (v0.475). Contrôlé par `pnpm test:a11y`.

## Rayons et ombres
- Rayons : `rounded-btn` 10 px (boutons, champs), `rounded-xl` 12 px, `rounded-tile` 14 px (tuiles, lignes cliquables), `rounded-2xl` 16 px, `rounded-panel` 20 px, `rounded-card` 22 px (cartes), `rounded-3xl` 24 px, `rounded-sheet` 26 px (grands panneaux), `rounded-4xl` 32 px, `rounded-full` (pastilles).
- Ombres : `shadow-xs` (repos), `shadow-card`, `shadow-pop` (survol, menus), `shadow-float` (fenêtres, tiroir), `shadow-accent` (bouton principal).
- Espacements : grille de 4 px ; 16 px entre cartes ; 32 px entre sections.

**Règle de lint (v0.516)** : dans `src/**/*.tsx`, `text-[15px]`, `rounded-[10px]` et `bg-[#1F6B3A]` sont refusés (`pnpm lint`) ; ajouter un jeton dans `globals.css` si aucun ne convient.

## Composants (`src/components/ui`, `src/components/shell`)
- `Button` / `buttonClass` (primaire, secondaire, fantôme, danger ; 40 et 32 px, 48 et 44 px au doigt), `Card` / `CardTitle`, `Badge`, `Input`, `Select`, `Label`, `Alert`, `EmptyState`, `PageHeader`, `tableClass`.
- `ActionForm` : formulaire d'action serveur, bouton occupé pendant l'envoi, message à côté du bouton.
- **Confirmation** (UX-19) : `askConfirm`, `confirmSubmit`, `confirmClick` (`confirm-dialog.tsx`), ou `ActionForm confirm="…"`. Une phrase qui dit la conséquence, « Annuler » a le focus, l'action à droite. `window.confirm` est refusé par le lint.
- **Accusé de réception** (UX-22) : le message reste à côté du bouton ; s'il est hors de l'écran, le même message apparaît en bas (`showToast`, `toast.tsx`, au-dessus de la barre du téléphone, 5 s).
- **Pluriels** (UX-20) : `pluriel(n, "alerte")` (`src/lib/format/pluriel.ts`) au lieu de « alerte(s) ».
- **Filtres** (UX-23) : `SubmitOnChange` dans tout formulaire GET de filtre (le choix s'applique tout seul ; le bouton ne reste qu'avec un champ texte). `ScopeFilter` ajoute les pastilles « Ce mois · Mois dernier · 30 jours · Cette année » et la période en toutes lettres (UX-24, `src/lib/format/periode.ts`).
- `FilterChips` (filtres d'une liste, jamais pour changer de page), `SubNav` (sous-pages), `Breadcrumbs` (pages de détail), `QuickSearch` (Ctrl K), `FigureCard`, `ScopeFilter`.

## Navigation
- En-tête : catégories (`CategoryBar`), bouton Restaurant, loupe (Ctrl K), cloche, menu du compte. Au téléphone : logo, « Module ▾ », cloche, compte ; barre d'onglets en bas.
- Colonne de gauche : 212 px, repliable en rail de 72 px ; les pages de la catégorie active et leurs sous-pages.
- Règles : `src/lib/shell/categories.ts`, `src/lib/shell/navigation.ts`.

## Mouvements
Courts et rares, coupés par `prefers-reduced-motion` : entrée de page, cascade des cartes, ouverture des panneaux, fenêtres (`animate-pop`). Un chiffre n'est jamais animé en comptant.

## Règles
- Toute valeur affichée vient d'un `Figure` ; une donnée absente s'affiche « Donnée manquante », jamais 0.
- États obligatoires : chargement (`loading.tsx`), vide (`EmptyState`), erreur (`error.tsx`, `Alert`).
- Accessibilité : labels associés, `aria-live` sur les résultats, focus visible, cibles de 44 px au doigt, contrastes AA, pas de défilement horizontal de 320 à 1920 px.
