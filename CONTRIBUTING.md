# Contribuer à ALTAIR

Ce guide dit comment une modification va d'une idée à la production. Les règles de fond (argent, multi-organisation,
journal, secrets) sont dans [CLAUDE.md](CLAUDE.md) : elles s'appliquent à tout le monde, humain ou agent.

## 1. Une branche, une pull request

- Une branche par tâche, partie de `main` à jour. Pull request ouverte en brouillon, décrite en français :
  ce qui change, ce qui a été vérifié, ce qui reste à décider.
- **Une fusion sur `main` met en ligne** (la CI construit l'image et déploie). Rien n'est fusionné sans l'accord du
  porteur du projet pour ce lot précis.
- Commits en français, à l'impératif ou au nom du lot (« Achats lot 2 : … »). Auteur : adresse `noreply` GitHub,
  jamais une adresse personnelle (dépôt public).

## 2. Écrire le code

- Un écran lit et écrit par un service (`src/lib/services/<domaine>/`), jamais par `db` directement. Un nouveau
  service va dans le dossier de son domaine et s'ajoute au tableau de `scripts/ranger-services.mjs` (un test le vérifie).
- Un service commence par `assertPermission`, filtre `organization_id`, vérifie l'établissement (`requireEstablishment`)
  et appelle `writeAudit` pour chaque écriture.
- Montants : `Money` / `toDecimal` (`src/lib/finance`). Une donnée absente s'affiche « Donnée manquante », jamais 0.
- React : pas d'effet qui recopie un état dans un autre ; utilisez les hooks de `src/lib/react/`. Images : `Img`
  (`src/components/ui/img.tsx`). Une exception de lint porte toujours sa raison :
  `// eslint-disable-next-line règle -- pourquoi`.
- Base : modifier le fichier du domaine dans `src/lib/db/schema/` (socle, achats, rh, finance, haccp, clients,
  outils ; une table qui référence un domaine plus loin dans cet ordre va dans le fichier de ce domaine), puis
  `pnpm db:generate`. Seuls les 5 derniers instantanés de `drizzle/meta/` sont gardés (l'historique reste dans Git). Une table avec `organization_id` termine sa
  migration par `SELECT altair_enable_tenant_rls();`. Un numéro de migration renuméroté reçoit un `when` croissant
  dans `drizzle/meta/_journal.json`, sinon la production l'ignore. Après une migration, `pnpm db:dictionnaire` (base
  locale migrée) met à jour `docs/donnees/` ; un test échoue s'il est en retard.
- Migrations en deux temps (ARC-21) : la version en ligne doit toujours tourner sur le nouveau schéma (les migrations
  passent avant la bascule, et l'ancienne image reste en ligne si la nouvelle échoue). On ajoute d'abord (nouvelle
  colonne, le code écrit dans les deux), on retire ou renomme dans une version suivante seulement, avec une ligne
  `-- deux-temps: <raison>` dans la migration (test `tests/unit/migrations-deux-temps.test.ts`).
- Données réelles (clients, salariés, tarifs) : jamais dans le dépôt. Secrets : uniquement `.env.local`.

## 3. Vérifier avant de pousser

```bash
pnpm format                    # Prettier : met en forme le code (vérifié en CI)
pnpm typecheck && pnpm lint && pnpm lint:dead
pnpm test                      # unitaires + intégration
pnpm build                     # puis pnpm start et pnpm test:e2e pour un changement d'écran
```

La CI refait tout : tests en 4 parts avec la couverture (fusionnée, plancher dans `scripts/coverage-floor.mjs`),
contrôles (typage, lint, code mort, failles des dépendances, build), parcours e2e et accessibilité. Une pull request ne
se fusionne que toute verte. Les parcours e2e sont rangés par module (`tests/e2e/parcours/`) : pour en relancer un,
`E2E_ONLY=06-haccp pnpm test:e2e`. Un changement des applications des stores (`mobile/`) les compile et lance HACCP et
POINTEUSE dans un émulateur Android (`mobile.yml`).

## 4. Chaque version

Le numéro de version est attribué au moment de la fusion (plusieurs lots avancent en parallèle) ; il ne descend jamais.
Une nouvelle version met à jour, dans le même commit :

| Fichier | Quoi |
|---|---|
| `package.json` | `version` |
| `versions/<x.y.z>.md` | Fiche de la version : note en langage simple pour la page « Nouveautés » et détail technique (format : [versions/README.md](versions/README.md) ; un test vérifie qu'elle se lit et correspond à `package.json`). `CHANGELOG.md` et `src/lib/releases/archive.ts` sont figés à la v0.643.1 |
| `DECISIONS.md` | Un ADR si un choix technique est fait |
| `KNOWN_ISSUES.md` | Les limites qui restent (identifiants K-…) |
| `ROADMAP.md`, `TASKS.md` | L'avancement |

## 5. Après la fusion

Suivre le déploiement jusqu'au contrôle de santé (« CI et déploiement » sur `main`). Si la nouvelle image ne répond
pas, l'ancienne reste en ligne. Procédures d'incident : [docs/exploitation/RUNBOOK.md](docs/exploitation/RUNBOOK.md).
