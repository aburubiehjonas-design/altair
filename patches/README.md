# Correctifs de dépendances

Appliqués par pnpm à chaque installation (`pnpm.patchedDependencies` dans `package.json`).

## `drizzle-orm@0.45.4.patch` (audit 360°, C10-144)

Écrire le texte d'une lecture et ranger ses lignes représentait environ un dixième du temps de calcul d'une page. Quatre
raccourcis, sans changement de résultat :

- `is()` : l'appartenance d'une classe Drizzle à une autre est cherchée une fois par classe, plus à chaque valeur ;
- `mapResultRow()` : la façon de lire chaque colonne est décidée une fois par requête, plus à chaque ligne ;
- `buildSelection()` : une seule virgule partagée entre les colonnes, au lieu d'une petite requête par virgule ;
- `buildQueryFromSourceParams()` (C12-336) : le texte et les valeurs sont écrits à la suite dans un seul résultat, et la nature de
  chaque morceau est cherchée une fois par classe, au lieu d'une petite requête par morceau fusionnée à chaque niveau.

Preuve : `tests/unit/drizzle-raccourcis.test.ts`.

**Mise à jour de drizzle-orm** : l'installation échoue tant que la ligne de `package.json` vise l'ancienne version. Refaire le
correctif sur la nouvelle version, ou retirer la ligne et le fichier : le site fonctionne sans, seulement un peu moins vite.
