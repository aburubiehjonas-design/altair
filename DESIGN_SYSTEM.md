# Design system ALTAIR — v5 « Épure »

Référence unique, réécrite pour la refonte « Épure » (20/12/2026, audit extrême UX/UI demandé par le porteur) à partir des jetons réels de `src/app/globals.css`. Un test (`tests/unit/design-system-doc.test.ts`) vérifie que chaque couleur citée ici existe dans `globals.css`. À tenir à jour à chaque lot.

Direction artistique (porteur, 05/12/2026) : minimaliste, simple et épuré, aux couleurs du logo ALTAIR. Un seul thème, **clair**, quel que soit le réglage de l'appareil (porteur, 01/12/2026). On reprend la clarté des références montrées, jamais leur nom, logo, illustrations ni palette.

## Identité
- Logo : `public/brand/altair-mark.svg`, `altair-wordmark.svg`, `altair-logo.svg` ; composants `AltairMark`, `AltairWordmark` (`src/components/brand/logo.tsx`).
- Favicon et icônes : `src/app/favicon.ico`, `src/app/icon.svg`, `public/brand/icon-*.png`, `apple-touch-icon.png`.
- Police : **Inter seule** (titres, menu, boutons, texte, chiffres tabulaires), libre (OFL), servie par l'application. Outfit est retiré (v5) : le mot « ALTAIR » reste dessiné par le logo. `font-display` et `font-serif` sont des alias d'Inter.
- Icônes : **lucide-react uniquement**. Pas d'émoji comme icône (UX-21) ; une étoile « ★ » reste permise dans un texte ou une option de liste (note d'avis).

## Couleurs de base (`:root`)
| Jeton | Valeur | Usage |
|---|---|---|
| `--bg` | #f3f4f6 | cadre : menu, catégories |
| `--canvas` | #fafbfc | panneau de contenu |
| `--surface` | #ffffff | cartes |
| `--surface-2` / `--surface-3` | #f2f4f7 / #e7eaef | survols, puits, pistes |
| `--border` / `--border-strong` | #e3e6eb / #cbd1da | filets |
| `--text` / `--text-muted` | #0f1c36 / #5a6377 | textes (`text-fg`, `text-muted`) |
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
| `text-tab` | 12 px fixes | libellés des onglets du bas (ne grossit pas avec la taille du texte de l'iPhone) |
| `text-sm` | 14 px | texte des formulaires et tableaux |
| `text-body` | 15 px | texte courant des listes et cartes |
| `text-base` / `text-lead` | 16 / 17 px | titre de carte, chiffre secondaire |
| `text-lg` `text-xl` | 18 / 20 px | sous-titres |
| `text-h3` `text-2xl` `text-h2` `text-h1` | 22 / 24 / 26 / 28 px | titres de page et gros chiffres |
| `text-3xl` `text-display` `text-4xl` | 30 / 34 / 36 px | chiffre phare |
| `text-hero` `text-hero-lg` | 46 / 54 px | site public, horloge de borne |

Sur ordinateur, `text-xs`, `text-meta` et `text-sm` restent à 12 / 12,5 / 13 px réels malgré le zoom de densité (v0.475). Contrôlé par `pnpm test:a11y`.

## Rayons et ombres
- Rayons (v5, resserrés) : `rounded-btn` 8 px (boutons, champs), `rounded-tile` 10 px, `rounded-xl` / `rounded-card` / `rounded-panel` 12 px (cartes), `rounded-2xl` 14 px, `rounded-3xl` 16 px, `rounded-sheet` 20 px (feuilles du téléphone, panneau de contenu), `rounded-4xl` 20 px, `rounded-full` (pastilles).
- Ombres (v5) : les surfaces posées sont **plates** (filet `border` seul) ; `shadow-xs`, `shadow-card` et `shadow-accent` ne dessinent plus rien. `shadow-pop` (menus, aide « i ») et `shadow-float` (fenêtres, tiroir) restent pour ce qui flotte.
- Pas de halo, de quadrillage ni de dégradé décoratif ; pas de soulèvement au survol (`.lift` renforce seulement le filet).
- Espacements : grille de 4 px ; 16 px entre cartes ; 24 px entre groupes.

**Règle de lint (v0.518)** : dans `src/**/*.tsx`, `text-[15px]`, `rounded-[10px]` et `bg-[#1F6B3A]` sont refusés (`pnpm lint`) ; ajouter un jeton dans `globals.css` si aucun ne convient.

## Composants (`src/components/ui`, `src/components/shell`)
- **En-tête de page (v5)** : `PageHeader` = titre (20 px téléphone, 24 px ordinateur) et actions sur la même ligne. Plus de surtitre. `meta` : courte ligne de contexte visible (restaurant, date, compteur) ; `description` : la phrase d'explication, toujours visible en petit (deux lignes au plus sur téléphone). Rien d'utile n'est caché (retour de Jonas du 20/12).
- **Petits titres de groupe (v5)** : en casse normale, demi-gras ; la règle de `globals.css` neutralise les anciennes CAPITALES espacées dans l'application et les pages de compte.
- **Pages de compte (v5)** : `AuthShell` (`src/app/inscription/shell.tsx`) = une colonne centrée, logo, titre court, formulaire à plat ; `AuthNotice` pour les messages ; `PasswordInput` (bouton « Afficher »).
- **Réglages (v5)** : `SettingsPage`, `SettingsGroup`, `SettingsLink`, `SettingsDisclosure` (`settings-list.tsx`) ; lignes de 52 px, pictogramme de 28 px. Utilisés par Mon compte, Modules, Mes restaurants.
- `Button` / `buttonClass` (primaire, secondaire, fantôme, danger ; 40 et 32 px, 48 et 44 px au doigt), `Card` / `CardTitle`, `Badge`, `Input`, `Select`, `Label`, `Alert`, `EmptyState`, `PageHeader`, `tableClass`.
- `ActionForm` : formulaire d'action serveur, bouton occupé pendant l'envoi, message à côté du bouton.
- **Confirmation** (UX-19) : `askConfirm`, `confirmSubmit`, `confirmClick` (`confirm-dialog.tsx`), ou `ActionForm confirm="…"`. Une phrase qui dit la conséquence, « Annuler » a le focus, l'action à droite. `window.confirm` est refusé par le lint.
- **Accusé de réception** (UX-22) : le message reste à côté du bouton ; s'il est hors de l'écran, le même message apparaît en bas (`showToast`, `toast.tsx`, au-dessus de la barre du téléphone, 5 s).
- **Pluriels** (UX-20) : `pluriel(n, "alerte")` (`src/lib/format/pluriel.ts`) au lieu de « alerte(s) ».
- **Filtres** (UX-23) : `SubmitOnChange` dans tout formulaire GET de filtre (le choix s'applique tout seul ; le bouton ne reste qu'avec un champ texte). `ScopeFilter` ajoute les pastilles « Ce mois · Mois dernier · 30 jours · Cette année » et la période en toutes lettres (UX-24, `src/lib/format/periode.ts`).
- `FilterChips` (filtres d'une liste, jamais pour changer de page), `SubNav` (sous-pages), `Breadcrumbs` (pages de détail), `QuickSearch` (Ctrl K), `FigureCard`, `ScopeFilter`.

## Navigation
- En-tête : catégories (`CategoryBar`), bouton Restaurant, loupe (Ctrl K), cloche, menu du compte. Au téléphone : logo, « Module ▾ », cloche, compte ; barre d'onglets en bas.
- Colonne de gauche : 212 px, repliable en rail de 72 px ; les pages de la catégorie active et leurs sous-pages. Pictogrammes de 16 px dans la teinte de la catégorie, sans pastille de fond (v5) ; ligne active = fond blanc et filet.
- En-tête de 60 px à l'ordinateur (v5).
- Règles : `src/lib/shell/categories.ts`, `src/lib/shell/navigation.ts`.

## Mouvements
Courts et rares, coupés par `prefers-reduced-motion` : entrée de page, ouverture des panneaux, fenêtres (`animate-pop`). La cascade des cartes est retirée (v5). Un chiffre n'est jamais animé en comptant.

## Règles
- Toute valeur affichée vient d'un `Figure` ; une donnée absente s'affiche « Donnée manquante », jamais 0.
- États obligatoires : chargement (`loading.tsx`), vide (`EmptyState`), erreur (`error.tsx`, `Alert`).
- Accessibilité : labels associés, `aria-live` sur les résultats, focus visible, cibles de 44 px au doigt, contrastes AA, pas de défilement horizontal de 320 à 1920 px.
