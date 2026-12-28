# Correctifs de dépendances

Appliqués par pnpm à chaque installation (`pnpm.patchedDependencies` dans `package.json`).

## `drizzle-orm@0.45.4.patch` (audit 360°, C10-144)

Écrire le texte d'une lecture et ranger ses lignes représentait environ un dixième du temps de calcul d'une page. Trois
raccourcis, sans changement de résultat :

- `is()` : l'appartenance d'une classe Drizzle à une autre est cherchée une fois par classe, plus à chaque valeur ;
- `mapResultRow()` : la façon de lire chaque colonne est décidée une fois par requête, plus à chaque ligne ;
- `buildSelection()` : une seule virgule partagée entre les colonnes, au lieu d'une petite requête par virgule.

Preuve : `tests/unit/drizzle-raccourcis.test.ts`.

**Mise à jour de drizzle-orm** : l'installation échoue tant que la ligne de `package.json` vise l'ancienne version. Refaire le
correctif sur la nouvelle version, ou retirer la ligne et le fichier : le site fonctionne sans, seulement un peu moins vite.

## `next@16.5.3.patch` (audit 360°, C10-151)

Un lien (`next/link`) n'est plus demandé en avance au serveur, sauf si `prefetch` est écrit dessus : une valeur par défaut
changée, dans les deux copies de `client/app-dir/link.js`.

Next interroge le serveur deux fois pour chaque lien qui passe à l'écran. Nos pages sont calculées à la demande et n'ont pas de
`loading.tsx` (ADR-324) : la réponse ne contient rien de la page, et le toucher la redemande en entier. Sur une liste, ces
demandes coûtaient au serveur jusqu'à trois fois la page elle-même. Next n'a pas de réglage général pour cela.

Preuve : `tests/unit/liens-sans-avance.test.ts`.

**Mise à jour de Next** : l'installation échoue tant que la ligne de `package.json` vise l'ancienne version.
`pnpm patch next@<version>`, remplacer `prefetch: prefetchProp = null` par `= false` dans les deux fichiers, puis
`pnpm patch-commit`. Ou retirer la ligne et le fichier : le site fonctionne sans, avec plus de demandes au serveur.
