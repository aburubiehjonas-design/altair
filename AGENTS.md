# Travailler sur Altaïr

Lis [CLAUDE.md](CLAUDE.md) et [CONTRIBUTING.md](CONTRIBUTING.md) avant de travailler sur le projet. Ce fichier contient les consignes communes aux agents de développement.

Pour reprendre une tâche, consulte la [feuille de route](ROADMAP.md), les [tâches](TASKS.md) et les [fiches de version](versions/) (avant la v0.644 : [journal des modifications](CHANGELOG.md) ; historique : [docs/suivi/](docs/suivi)). Vérifie dans Git la branche et le dernier commit de la tâche.

Lorsque Claude et Codex travaillent en parallèle, utilise une branche par tâche. Pour transmettre le travail, résume dans la pull request les changements, les vérifications effectuées et les décisions qui restent à prendre.

Une fusion sur `main` déclenche le déploiement en production. Rien n'est fusionné sans l'accord du porteur pour ce lot précis, quel que soit l'agent (règle en vigueur depuis le 2 décembre 2026). Après son accord et une CI verte, fusionne et suis le déploiement jusqu'au résultat du contrôle de santé. Prépare une fiche `versions/<version>.md` à chaque nouvelle version (voir [CONTRIBUTING.md](CONTRIBUTING.md)).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
