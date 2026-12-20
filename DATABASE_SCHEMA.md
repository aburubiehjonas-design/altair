# Base de données

Ce fichier n'est plus tenu à la main (il datait de la v0.1). La description à jour de la base est générée depuis les
migrations : [docs/donnees/DICTIONNAIRE.md](docs/donnees/DICTIONNAIRE.md) (296 tables : rôle, colonnes, clés, index,
contrôles, déclencheurs, isolation) et les schémas des relations par domaine dans [docs/donnees/erd/](docs/donnees/erd/).
Source de vérité : `src/lib/db/schema/` (un fichier par domaine) ; migrations SQL : `drizzle/`. Règles de données (précision des montants, clés « même restaurant », éléments à supprimer après accord) : `docs/regles/REGLES_DONNEES.md`.

Source de vérité du schéma : `src/lib/db/schema/` (un fichier par domaine) ; migrations SQL : `drizzle/`. Après une migration :
`pnpm db:dictionnaire` (base locale migrée), puis committer `docs/donnees/` (un test vérifie qu'il est à jour).
