# Fiches de version

Une fiche par version : `versions/<version>.md` (ex. `versions/0.644.0.md`). Elle remplace, depuis la v0.644, l'ajout
d'une note dans `src/lib/releases.ts` et d'un paragraphe en haut de `CHANGELOG.md` : deux lots préparés en même temps
écrivent chacun leur propre fichier, donc plus de conflit au moment de fusionner (audit de propreté du 20/12/2026, PR-03).

Les versions jusqu'à la v0.643.1 restent dans `src/lib/releases/archive.ts` (page Nouveautés) et `CHANGELOG.md`
(détail technique). Ces deux fichiers sont figés : ne plus rien y ajouter.

## Format

```md
---
version: 0.644.0
date: 2026-12-20
titre: Titre court pour la page Nouveautés
---

# Nouveautés
- Ce qui change pour l'utilisateur, en une phrase simple. → /chemin-facultatif
- Une ligne par changement ; une ligne trop longue peut continuer sur la ligne suivante, indentée.

# Corrigé
- Facultatif : ce qui a été réparé, en langage simple.

# Détail technique
Texte libre pour les développeurs (ce qui allait dans CHANGELOG.md) : constats, fichiers, migration, décision, restes.
```

- `version` est aussi le nom du fichier, et celui de `package.json` pour la version publiée.
- Le lien `→ /chemin` est facultatif et ne vise qu'une page d'ALTAIR.
- La page « Nouveautés » lit les fiches au démarrage du serveur. Le test `tests/unit/releases.test.ts` vérifie que
  chaque fiche se lit, que les versions sont uniques et que celle de `package.json` est la plus récente.
- Changer de numéro : `pnpm renumeroter 0.644.0 0.645.0` renomme la fiche et corrige son en-tête.
