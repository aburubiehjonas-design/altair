# Design system : état actuel et proposition

## 1. État mesuré (code v0.462, comptages grep sur src/)
| Sujet | Mesure | Constat |
|---|---|---|
| Tailles de texte arbitraires | 13 valeurs : 11 px ×629, 13 ×528, 15 ×229, 26 ×79, 12 ×58, 10 ×44, 17 ×43, 22 ×22, 28 ×19, 14 ×16, 9 ×12, 16 ×8 (+ 1 481 text-xs) | pas d'échelle unique ; 685 usages sous 12 px |
| Zoom de densité ordinateur | `--app-zoom` 0,85 / 0,875 / 0,9 selon la largeur | réduit toutes les tailles, y compris les légendes déjà petites |
| Rayons | 14 valeurs (10 px ×648, full ×421, xl ×358, 2xl ×197, lg ×144, var(--radius-card) ×107…) | les jetons (12 px champs/boutons, 20 px cartes) sont minoritaires |
| Hauteurs de contrôles | h-9 ×534, h-11 ×376, h-10 ×340, h-8 ×204, h-12 ×127, h-14 ×73, h-7 ×38 | 7 hauteurs, aucune ne dépend du type de pointeur |
| Couleurs en dur | 143 hex dans les pages (#1F6B3A ×25, #A3242A ×16, #C0262D ×13, #D9EEDD ×10…) | contredit la règle « aucune couleur en dur » de DESIGN_SYSTEM.md |
| Boutons | 451 Button/buttonClass contre 374 `<button className=…>` faits main | apparence et taille variables pour une même action |
| Confirmations | 18 fichiers `confirm()` natifs, 9 `<dialog>` maison | voir UX-19 |
| Retours | 99 aria-live, ≈ 10 toasts, beaucoup de retours par rechargement | voir UX-22 |
| Infobulles | 1 041 `title=` | invisibles au doigt, voir UX-16 |
| Pluriels | 443 « (s) » | voir UX-20 |
| Icônes | lucide dans 229 fichiers ; émojis ★ ✓ 🍽 ✍ ⚠ 📎 📌 ✨ | voir UX-21 |
| Panneaux repliables | 129 `<details>` | bon outil de divulgation progressive, à styler de façon unique |
| États | 352 EmptyState, 2 loading.tsx, 1 error.tsx | états vides bons ; chargements et erreurs globaux seulement |
| Documentation | DESIGN_SYSTEM.md mélange v3 (bordeaux) et v4, valeurs périmées | voir UX-17 |

## 2. Proposition : jetons et règles (à écrire dans globals.css et DESIGN_SYSTEM.md)
Les couleurs de la charte v4 « Aigle tricolore » (logo de Jonas) ne changent pas. Mode clair uniquement.

**Couleurs** (existantes) : `--bg` ivoire #F4F0E6, `--canvas` #FBF9F4, `--surface` blanc, `--text` #13213F, `--text-muted` #566079, `--accent` marine #0C3974, `--aube` rouge #C42F33 (rare), `--danger` #A8330A, `--success`, `--warning`, `--info`, `--mod-*` par module. Ajouter `--success-strong`, `--danger-strong` pour remplacer les 143 hex.

**Typographie** (tailles AFFICHÉES, zoom compris) :
| Jeton | Taille / interligne | Usage |
|---|---|---|
| `display` | 28/34 Outfit 700 | titre de page (téléphone 24) |
| `section` | 18/24 Outfit 700 | titre de section |
| `card` | 15/22 Outfit 600 | titre de carte, ligne principale de liste |
| `body` | 14/20 Inter | texte |
| `meta` | 13/18 Inter | sous-ligne |
| `caption` | **12/16 Inter, plancher** | légende, unité, date |
| `figure` | 30/36 Inter 700 tabulaire | chiffre clé |
Le zoom ordinateur ne doit plus faire passer `caption` sous 12 px affichés (tailles compensées : `calc(12px / var(--app-zoom))` pour caption et meta).

**Espacement** : grille de 4 px ; 8 entre cibles tactiles ; 16 entre cartes ; 24–32 entre sections.
**Rayons** : 8 (pastilles, petits contrôles), 12 (champs, boutons), 20 (cartes), full (avatars, chips).
**Contrôles** : souris 40 (sm 32) ; doigt (`pointer:coarse`) 48 (sm 44) ; icône seule 44 × 44 au doigt ; zone de clic des liens d'action 44 px.
**Composants à créer ou unifier** : `Button` (seul autorisé), `IconButton` (aria-label obligatoire), `Chip`/`FilterChips` (filtres), `ConfirmDialog`, `Toast`, `Toggletip`, `ScrollTable` (région focalisable), `Breadcrumb` (dans PageHeader), `DateRangeChips`, `ListCard` (liste au téléphone), `ModuleSwitcher` (en-tête téléphone), `AccountMenu`.
**États obligatoires** pour chaque composant interactif : repos, survol (souris), focus visible (anneau `--ring` 2 px), pressé, désactivé (opacité 50 % + curseur), occupé (texte « … » + aria-busy), erreur (bordure danger + message lié par aria-describedby), succès (toast).
**Animations** : 120–200 ms, ease-out ; toutes coupées par `prefers-reduced-motion` (déjà le cas) ; jamais d'animation sur un chiffre.
**Responsive** : tailles pilotées par le pointeur (souris ou doigt), mise en page pilotée par la largeur (téléphone < 768, tablette 768–1279, ordinateur ≥ 1280) ; tableau → cartes sous 768 px ; action principale fixe en bas au téléphone.
**Accessibilité** : contraste texte ≥ 4,5:1, pictogrammes et bordures d'état ≥ 3:1 ; une information jamais portée par la seule couleur (pictogramme + mot) ; un h1 par page ; focus piégé dans les modales et rendu à l'élément d'origine.

## 3. Garde-fous proposés (avec le fil « code », qui installe ESLint au lot 1)
Règles de lint dans `src/app` et `src/components` : interdire `text-[Npx]` < 12, `rounded-[Npx]`, `#[0-9a-f]{6}`, `confirm(`, `<button className=` hors composants de base ; test unitaire qui vérifie que chaque jeton de DESIGN_SYSTEM.md existe dans globals.css.
