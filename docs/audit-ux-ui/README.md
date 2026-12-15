# Audit UX/UI d'ALTAÏR — 15/12/2026 (v0.462)

Rapport lisible en ligne : https://claude.ai/artifact/T5EEvLknacjNebYjPFLE23

Audit complet de l’expérience utilisateur, de l'ergonomie, du design et de l'accessibilité, demandé par le porteur le 15/12/2026. **Audit seulement : aucune interface n'a été modifiée.** Les améliorations seront faites lot par lot après son choix.

**Note actuelle : 63/100 · note cible ≈ 88–90/100 après 5 lots.** 38 problèmes : 0 P0, 5 P1, 19 P2, 12 P3, 2 P4.

| Document | Contenu |
|---|---|
| [01-rapport-executif.md](01-rapport-executif.md) | Synthèse, notes, 5 constats majeurs, points forts, lots, décisions |
| [02-methode-et-notation.md](02-methode-et-notation.md) | Méthode, outils, grille des 15 critères, notes par module |
| [03-inventaire-pages.md](03-inventaire-pages.md) | Les 430 pages, état (visible, masquée, hors appli), mesures |
| [04-navigation.md](04-navigation.md) | Cartographie actuelle, navigation proposée, navigation par profil |
| [05-profils-et-parcours.md](05-profils-et-parcours.md) | 22 profils métier, parcours clés (clics, écrans, champs) |
| [06-modules.md](06-modules.md) | Rapport par module |
| [07-problemes.md](07-problemes.md) | UX-01 à UX-38 : fiches complètes (17 champs), classement par criticité |
| [08-design-system.md](08-design-system.md) | État mesuré du design system et proposition de jetons/composants |
| [09-accessibilite-responsive-performance.md](09-accessibilite-responsive-performance.md) | WCAG 2.2 AA, tailles d'écran, vitesse |
| [10-plan-de-refonte-et-tests.md](10-plan-de-refonte-et-tests.md) | Quick wins, chantiers structurels, lots, efforts, tests de non-régression |
| [11-couverture-et-limites.md](11-couverture-et-limites.md) | Matrice de couverture, éléments non vérifiés, reproduction |
| [maquettes/](maquettes/) | 3 planches avant/après (navigation ordinateur, téléphone, lisibilité) |
| [captures/](captures/) | 21 captures réelles (ordinateur, téléphone, 320 px, tablette, 1920 px) |
| [donnees/](donnees/) | mesures-pages.csv, problemes.csv, axe.json, navigation.json |
| [outils/](outils/) | scripts Playwright pour refaire les mesures |

Données : 100 % fictives (organisation de démonstration locale `is_demo`). Aucune donnée réelle, aucun test en production.

Suivi : à chaque lot livré, indiquer ici le statut de chaque UX-xx (corrigé dans vX.Y, mesure après) pour ne jamais refaire l'audit de zéro.
